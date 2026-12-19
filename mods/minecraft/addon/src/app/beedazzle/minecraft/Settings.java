package app.beedazzle.minecraft;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.List;

/** Three fixed switches, never commands, paths, scripts or serialized Java objects. */
public record Settings(boolean gold, boolean bees, boolean restore) {
    public static final Settings OFF = new Settings(false, false, false);

    public static Settings read(Path file) throws IOException {
        BasicFileAttributes attrs;
        try {
            attrs = Files.readAttributes(file, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        } catch (NoSuchFileException absent) {
            return OFF;
        }
        if (!attrs.isRegularFile() || attrs.size()>128) throw new IOException("Unexpected settings file");
        List<String> lines = Files.readAllLines(file, StandardCharsets.US_ASCII);
        if (lines.size()!=4 || !lines.get(0).equals("beedazzle/1") ||
            !lines.get(1).matches("gold=[01]") || !lines.get(2).matches("bees=[01]") ||
            !lines.get(3).matches("restore=[01]")) throw new IOException("Malformed settings");
        boolean restore=lines.get(3).endsWith("1");
        return new Settings(!restore && lines.get(1).endsWith("1"),lines.get(2).endsWith("1"),restore);
    }

    public void save(Path file) throws IOException {
        String text="beedazzle/1\ngold="+(gold&&!restore?1:0)+"\nbees="+(bees?1:0)+"\nrestore="+(restore?1:0)+"\n";
        atomicWrite(file,text);
    }

    static void atomicWrite(Path file,String text) throws IOException {
        Path tmp=Files.createTempFile(file.getParent(),".bd-",".tmp");
        try {
            Files.writeString(tmp,text,StandardCharsets.US_ASCII,StandardOpenOption.TRUNCATE_EXISTING);
            Files.move(tmp,file,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }
}
