package beedazzle;

import com.sun.net.httpserver.*;
import javax.tools.*;
import java.io.*;
import java.lang.instrument.*;
import java.lang.reflect.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** An explicit, in-process Java instrumentation session. No window or input proxy. */
public final class BeeRuntime {
    private static HttpServer server;
    private static ExecutorService executor;
    private static Instrumentation instrumentation;
    private static String token;
    private static final Map<String, Change> changes = new LinkedHashMap<>();
    private static volatile long lastRequest;
    private record Change(String source, Context context) {}

    public static synchronized void agentmain(String options, Instrumentation inst) throws Exception {
        Properties config = new Properties();
        try (var input = Files.newInputStream(Path.of(options))) { config.load(input); }
        if (Long.parseLong(config.getProperty("pid")) != ProcessHandle.current().pid()) throw new SecurityException("Wrong target process.");
        String nextToken = config.getProperty("token", "");
        if (!nextToken.matches("[a-f0-9]{64}")) throw new SecurityException("Invalid connection token.");
        stop();
        instrumentation = inst; token = nextToken; lastRequest = System.currentTimeMillis();
        server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
        executor = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(r, "BeeDazzle runtime"); t.setDaemon(true); return t; });
        server.setExecutor(executor); server.createContext("/", BeeRuntime::handle); server.start();
        var descriptor = Map.of("pid", ProcessHandle.current().pid(), "port", server.getAddress().getPort(), "token", token,
            "startedAt", ProcessHandle.current().info().startInstant().orElseThrow().toEpochMilli());
        Files.writeString(Path.of(config.getProperty("connection")), json(descriptor), StandardCharsets.UTF_8);
        final String session = token;
        Thread watchdog = new Thread(() -> {
            while (Objects.equals(token, session)) {
                try { Thread.sleep(5000); } catch (InterruptedException ignored) { return; }
                if (System.currentTimeMillis() - lastRequest > 60000) {
                    synchronized (BeeRuntime.class) { if (Objects.equals(token, session)) stop(); }
                    return;
                }
            }
        }, "BeeDazzle disconnect watcher");
        watchdog.setDaemon(true); watchdog.start();
    }
    private static void handle(HttpExchange exchange) throws IOException {
        int status = 200; Object result;
        try {
            String auth = exchange.getRequestHeaders().getFirst("Authorization");
            String host = exchange.getRequestHeaders().getFirst("Host");
            if (!exchange.getRequestMethod().equals("POST") || exchange.getRequestHeaders().containsKey("Origin") ||
                !Objects.equals(host, "127.0.0.1:" + server.getAddress().getPort()) || auth == null ||
                !MessageDigest.isEqual(auth.getBytes(StandardCharsets.UTF_8), ("Bearer " + token).getBytes(StandardCharsets.UTF_8))) {
                status = 403; result = Map.of("error", "Private runtime session required.");
            } else {
                lastRequest = System.currentTimeMillis();
                byte[] bytes = exchange.getRequestBody().readNBytes(262145);
                if (bytes.length > 262144) throw new IllegalArgumentException("Runtime request is too large.");
                Properties input = new Properties(); input.load(new ByteArrayInputStream(bytes));
                synchronized (BeeRuntime.class) { result = dispatch(input); }
            }
        } catch (Throwable error) {
            status = 400;
            Throwable cause = error instanceof InvocationTargetException && error.getCause() != null ? error.getCause() : error;
            result = Map.of("error", String.valueOf(cause));
        }
        byte[] response = json(result).getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, response.length);
        try (var output = exchange.getResponseBody()) { output.write(response); }
    }
    private static Object dispatch(Properties input) throws Exception {
        String operation = input.getProperty("operation", "status");
        String value = new String(Base64.getDecoder().decode(input.getProperty("value", "")), StandardCharsets.UTF_8);
        if (operation.equals("status")) return Map.of("pid", ProcessHandle.current().pid(), "runtime", "jvm", "inProcess", true,
            "javaVersion", System.getProperty("java.version"), "compiler", ToolProvider.getSystemJavaCompiler() != null,
            "retransform", instrumentation.isRetransformClassesSupported(), "changes", new ArrayList<>(changes.keySet()));
        if (operation.equals("classes")) return Arrays.stream(instrumentation.getAllLoadedClasses()).map(Class::getName)
            .filter(n -> n.toLowerCase(Locale.ROOT).contains(value.toLowerCase(Locale.ROOT))).sorted().limit(500).toList();
        if (operation.equals("inspect")) {
            Class<?> type = findClass(value);
            return Map.of("name", type.getName(), "loader", String.valueOf(type.getClassLoader()), "modifiable", instrumentation.isModifiableClass(type),
                "methods", Arrays.stream(type.getDeclaredMethods()).map(Method::toGenericString).sorted().limit(300).toList(),
                "fields", Arrays.stream(type.getDeclaredFields()).map(Field::toGenericString).sorted().limit(300).toList());
        }
        String id = input.getProperty("id", "experiment");
        if (!id.matches("[A-Za-z0-9_-]{1,80}")) throw new IllegalArgumentException("Invalid change ID.");
        if (operation.equals("remove")) { remove(id); return Map.of("removed", id); }
        if (operation.equals("reset")) { for (String key : new ArrayList<>(changes.keySet())) remove(key); return Map.of("reset", true); }
        if (!operation.equals("apply")) throw new IllegalArgumentException("Unknown runtime operation.");
        if (value.length() > 100000) throw new IllegalArgumentException("Source exceeds 100 KB.");
        Method entry = compile(value); // Compilation must succeed before touching the old change.
        Change old = changes.get(id); remove(id);
        Context context = new Context();
        try {
            Object answer = entry.invoke(null, context);
            changes.put(id, new Change(value, context));
            return Map.of("id", id, "pid", ProcessHandle.current().pid(), "inProcess", true, "result", String.valueOf(answer));
        } catch (Throwable error) {
            context.close();
            if (old != null) {
                Context restore = new Context();
                try { compile(old.source()).invoke(null, restore); changes.put(id, new Change(old.source(), restore)); }
                catch (Throwable failed) { restore.close(); error.addSuppressed(failed); }
            }
            if (error instanceof Exception exception) throw exception;
            throw new RuntimeException(error);
        }
    }
    private static Class<?> findClass(String name) throws ClassNotFoundException {
        var matches = Arrays.stream(instrumentation.getAllLoadedClasses()).filter(c -> c.getName().equals(name)).toList();
        if (matches.size() != 1) throw new ClassNotFoundException("Expected one loaded class named " + name + "; found " + matches.size());
        return matches.get(0);
    }
    public static final class Context implements AutoCloseable {
        private final Deque<Runnable> cleanup = new ArrayDeque<>();
        private final AtomicBoolean active = new AtomicBoolean(true);
        public Instrumentation instrumentation() { return instrumentation; }
        public boolean active() { return active.get(); }
        public Class<?> findClass(String name) throws ClassNotFoundException { return BeeRuntime.findClass(name); }
        public synchronized void onCleanup(Runnable action) { if (active.get()) cleanup.push(action); else action.run(); }
        // Register exact-class hooks and restore the original bytecode on Undo/disconnect.
        public synchronized void transform(Class<?> type, ClassFileTransformer hook) throws Exception {
            if (!active.get()) throw new IllegalStateException("Change ended.");
            if (!instrumentation.isRetransformClassesSupported() || !instrumentation.isModifiableClass(type)) throw new IllegalStateException("This class cannot be retransformed.");
            ClassFileTransformer scoped = new ClassFileTransformer() {
                public byte[] transform(ClassLoader loader, String name, Class<?> changed, java.security.ProtectionDomain domain, byte[] bytes) throws IllegalClassFormatException {
                    return changed == type ? hook.transform(loader, name, changed, domain, bytes) : null;
                }
            };
            instrumentation.addTransformer(scoped, true);
            try { instrumentation.retransformClasses(type); }
            catch (Exception error) { instrumentation.removeTransformer(scoped); throw error; }
            onCleanup(() -> { instrumentation.removeTransformer(scoped); try { instrumentation.retransformClasses(type); } catch (Exception e) { throw new RuntimeException(e); } });
        }
        public synchronized void close() {
            active.set(false);
            RuntimeException failure = null;
            while (!cleanup.isEmpty()) { try { cleanup.pop().run(); } catch (Throwable e) { if (failure == null) failure = new RuntimeException("Cleanup failed", e); else failure.addSuppressed(e); } }
            if (failure != null) throw failure;
        }
    }
    private static void remove(String id) { Change change = changes.get(id); if (change != null) { change.context().close(); changes.remove(id); } }
    private static synchronized void stop() {
        for (String id : new ArrayList<>(changes.keySet())) { try { remove(id); } catch (Throwable ignored) {} }
        if (server != null) { server.stop(0); server = null; }
        if (executor != null) { executor.shutdownNow(); executor = null; }
        token = null;
    }
    private static Method compile(String body) throws Exception {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("This runtime has no Java compiler. Use a full JDK matching this app.");
        String name = "beedazzle.generated.Change";
        String source = "package beedazzle.generated; import beedazzle.BeeRuntime; public class Change { public static Object run(BeeRuntime.Context ctx) throws Exception {\n" + body + "\n}}";
        DiagnosticCollector<JavaFileObject> diagnostics = new DiagnosticCollector<>();
        var standard = compiler.getStandardFileManager(diagnostics, Locale.ROOT, StandardCharsets.UTF_8);
        var output = new HashMap<String, ByteArrayOutputStream>();
        var manager = new ForwardingJavaFileManager<StandardJavaFileManager>(standard) {
            public JavaFileObject getJavaFileForOutput(Location location, String className, JavaFileObject.Kind kind, FileObject sibling) {
                return new SimpleJavaFileObject(URI.create("memory:///" + className.replace('.', '/') + kind.extension), kind) {
                    public OutputStream openOutputStream() { var stream = new ByteArrayOutputStream(); output.put(className, stream); return stream; }
                };
            }
        };
        JavaFileObject input = new SimpleJavaFileObject(URI.create("string:///beedazzle/generated/Change.java"), JavaFileObject.Kind.SOURCE) {
            public CharSequence getCharContent(boolean ignore) { return source; }
        };
        String agentPath = Path.of(BeeRuntime.class.getProtectionDomain().getCodeSource().getLocation().toURI()).toString();
        List<String> options = List.of("-proc:none", "-classpath", System.getProperty("java.class.path") + File.pathSeparator + agentPath);
        boolean ok;
        try { ok = compiler.getTask(null, manager, diagnostics, options, null, List.of(input)).call(); }
        finally { manager.close(); }
        if (!ok) throw new IllegalArgumentException("Compilation failed: " + diagnostics.getDiagnostics().toString());
        ClassLoader loader = new ClassLoader(BeeRuntime.class.getClassLoader()) {
            protected Class<?> findClass(String requested) throws ClassNotFoundException {
                var bytes = output.get(requested);
                if (bytes == null) throw new ClassNotFoundException(requested);
                byte[] data = bytes.toByteArray(); return defineClass(requested, data, 0, data.length);
            }
        };
        return loader.loadClass(name).getMethod("run", Context.class);
    }
    private static String json(Object value) {
        if (value == null) return "null";
        if (value instanceof Boolean || value instanceof Number) return value.toString();
        if (value instanceof Map<?, ?> map) return "{" + String.join(",", map.entrySet().stream().map(e -> json(e.getKey().toString()) + ":" + json(e.getValue())).toList()) + "}";
        if (value instanceof Collection<?> list) return "[" + String.join(",", list.stream().map(BeeRuntime::json).toList()) + "]";
        StringBuilder out = new StringBuilder("\"");
        for (char c : value.toString().toCharArray()) {
            if (c == '\\' || c == '"') out.append('\\').append(c);
            else if (c < 32) out.append(String.format("\\u%04x", (int)c));
            else out.append(c);
        }
        return out.append('"').toString();
    }
}
