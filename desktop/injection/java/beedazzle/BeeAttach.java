package beedazzle;

import com.sun.tools.attach.VirtualMachine;
import java.nio.file.*;
import java.util.*;

public final class BeeAttach {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Expected PID and connection configuration.");
        long pid = Long.parseLong(args[0]);
        Properties config = new Properties();
        try (var input = Files.newInputStream(Path.of(args[1]))) { config.load(input); }
        ProcessHandle target = ProcessHandle.of(pid).orElseThrow(() -> new IllegalStateException("Target exited."));
        long started = target.info().startInstant().orElseThrow().toEpochMilli();
        long expected = Long.parseLong(config.getProperty("startedAt"));
        if (Math.abs(started - expected) > 2000) throw new IllegalStateException("The selected process restarted. Select it again.");
        String command = target.info().command().orElseThrow();
        if (!Path.of(command).toRealPath().equals(Path.of(config.getProperty("executable")).toRealPath())) throw new SecurityException("The selected executable changed.");
        VirtualMachine vm = VirtualMachine.attach(Long.toString(pid));
        try { vm.loadAgent(config.getProperty("agent"), args[1]); }
        finally { vm.detach(); }
    }
}
