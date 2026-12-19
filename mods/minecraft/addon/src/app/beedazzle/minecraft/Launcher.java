package app.beedazzle.minecraft;

import java.io.IOException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Entry for the user's Java Edition launcher installation. This is an ordinary, opt-in
 * startup hook. It never receives an Instrumentation object, modifies a class, attaches
 * to an existing process, opens a socket, reads launch arguments or runs downloaded code.
 */
public final class Launcher {
    private static final AtomicBoolean STARTED = new AtomicBoolean();
    private Launcher() {}

    public static void premain(String ignored) {
        try {
            if (!STARTED.compareAndSet(false, true) || !rightClient()) return;
            // Let the game initialize itself on its own render thread before using client classes.
            Thread worker = new Thread(() -> {
                try {
                    Thread.sleep(6500);
                    Client.start();
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                } catch (LinkageError | RuntimeException unavailable) {
                    System.err.println("[BeeDazzle] Minecraft integration unavailable: " + unavailable.getClass().getSimpleName());
                }
            }, "BeeDazzle / Singleplayer");
            worker.setDaemon(true);
            worker.setPriority(Thread.NORM_PRIORITY - 1);
            worker.start();
        } catch (Exception | LinkageError unavailable) {
            System.err.println("[BeeDazzle] This installation is unsupported. Gameplay is unchanged.");
        }
    }

    private static boolean rightClient() throws IOException {
        ClassLoader loader = Launcher.class.getClassLoader();
        URL main = loader.getResource("net/minecraft/client/main/Main.class");
        if (main == null || !"jar".equals(main.getProtocol())) return false;
        // Check the metadata in the same client archive, not another library's version.json.
        String path = main.toExternalForm();
        if (!path.startsWith("jar:file:") || !path.contains("!/")) return false;
        URL version = java.net.URI.create(path.substring(0, path.indexOf("!/")) + "!/version.json").toURL();
        try (var in = version.openStream()) {
            String data = new String(in.readNBytes(8192), StandardCharsets.UTF_8);
            return data.replaceAll("\\s", "").contains("\"id\":\"26.1.2\"");
        }
    }
}
