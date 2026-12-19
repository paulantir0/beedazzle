package app.beedazzle.minecraft;

import java.nio.file.*;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.nio.charset.StandardCharsets;
import java.util.HexFormat;
import java.io.IOException;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.*;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.level.storage.LevelResource;

/** Server-thread rule owner. Changing worlds must not carry over settings, entities or undo history. */
public final class Game {
    private final Path root;
    private ServerPlayer owner;
    private ServerLevel level;
    private Swarm swarm;
    private Gold gold;
    private Path switches;
    private String world;
    private int lastTick=-1;
    private long lastRead,lastReport;
    private Settings rules=Settings.OFF;
    private boolean failed;
    private int retries;
    private final java.util.ArrayDeque<Change> inputs = new java.util.ArrayDeque<>();
    private volatile View view;
    public record View(Settings settings,int blocks,int impacts,int population,boolean failed) {}
    public enum Change { GOLD, BEES, RESTORE }
    public Game(Path gameDir) {root=gameDir.resolve("beedazzle");}
    public View view(){return view;}

    private static String hash(String s) {
        try {
            byte[] id=MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(id,0,16);
        } catch(NoSuchAlgorithmException e){throw new IllegalStateException(e);}
    }

    private void select(ServerPlayer p) throws IOException {
        close();
        owner=p;
        level=owner.level();
        var base=level.getServer().getWorldPath(LevelResource.ROOT).toAbsolutePath().normalize();
        world=hash(base.toString()+Character.toString(0)+level.getSeed()+Character.toString(0)+level.dimension().identifier());
        var folder=root.resolve("worlds").resolve(world);
        for(Path dir:new Path[]{root,root.resolve("worlds"),folder}){
            if(Files.isSymbolicLink(dir))throw new IOException("Linked directory");
            Files.createDirectories(dir);
        }
        switches=folder.resolve("switches.txt");
        rules=Settings.read(switches);
        gold=new Gold(level,folder);
        lastRead=lastReport=0;
        lastTick=-1;
    }

    // The only write target is this installation's private settings directory. Do not expose save names.
    private void report(long time) throws IOException {
        view=new View(rules,gold.count(),swarm==null?0:swarm.hits(),swarm==null?0:swarm.population(),false);
        if(time-lastReport<1000)return;
        try {
            Settings.atomicWrite(root.resolve("active.json"),
            "{\"v\":1,\"world\":\""+world+"\",\"at\":"+time+",\"blocks\":"+view.blocks()+
            ",\"gold\":"+rules.gold()+",\"bees\":"+rules.bees()+",\"restoring\":"+rules.restore()+
            ",\"hits\":"+view.impacts()+",\"population\":"+view.population()+"}\n");
            lastReport=time;
        } catch (FileSystemException busy) {
            // Reading the heartbeat can delay a replacement on Windows. The desktop
            // will disconnect if it stays unreadable. Gameplay needs no heartbeat.
            lastReport=time-800;
        }
    }
    public void tick(MinecraftServer server, BlockPos tapped, Change change){
        try {
            if(server==null||!server.isSingleplayer()||server.isPublished()
                  ||!server.isRunning()||server.getPlayerList().getPlayers().size()!=1){
                if(owner!=null)close();
                return;
            }
            ServerPlayer p=server.getPlayerList().getPlayers().getFirst();
            if(p!=owner||level!=p.level())select(p);
            if(failed)return;
            if(change!=null && inputs.size()<16)inputs.addLast(change);
            long time=System.currentTimeMillis();
            if(time-lastRead>=245||!inputs.isEmpty()) {
                Settings fresh=Settings.read(switches);
                if(!inputs.isEmpty()){
                    fresh=switch(inputs.getFirst()) {
                        case GOLD -> new Settings(!fresh.gold(),fresh.bees(),false);
                        case BEES -> new Settings(fresh.gold(),!fresh.bees(),fresh.restore());
                        case RESTORE -> new Settings(false,fresh.bees(),true);
                    };
                    fresh.save(switches);
                    inputs.removeFirst();
                }
                lastRead=time;
                if(!fresh.equals(rules)){rules=fresh;lastReport=0;}
            }
            if(!rules.bees()&&swarm!=null){swarm.close();swarm=null;}
            int tick=server.getTickCount();
            if(tick!=lastTick&&!server.isPaused()){
                lastTick=tick;
                if(rules.restore()&&gold.restore()==0){
                    var finished=new Settings(false,rules.bees(),false);
                    finished.save(switches);
                    rules=finished;
                    lastReport=0;
                }
                if(!p.isSpectator()&&p.isAlive()){
                    if(rules.bees()&&swarm==null)swarm=new Swarm(owner);
                    if(rules.gold())gold.touch(owner,tapped);
                }
                if(swarm!=null)swarm.tick();
            } else if(tapped!=null&&rules.gold()&&p.isAlive()&&!p.isSpectator()&&!server.isPaused()){
                gold.touch(owner,tapped);
            }
            report(time);
            retries=0;
        } catch(IOException|RuntimeException|LinkageError e){
            // Never wait on the server thread for a Windows sharing lock. Retry only
            // file-system races. Malformed configuration always stops immediately.
            if (e instanceof FileSystemException && gold!=null && retries++<16) {
                lastRead=0;
                return;
            }
            if(!failed){
                String at="unknown";
                for(var frame:e.getStackTrace())if(frame.getClassName().startsWith("app.beedazzle.")){
                    at=frame.getFileName()+":"+frame.getLineNumber();break;
                }
                System.err.println("[BeeDazzle] Rules suspended. "+e.getClass().getSimpleName()+" in "+at);
                failed=true;
            }
            if(swarm!=null){swarm.close();swarm=null;}
            view=new View(Settings.OFF,0,0,0,true);
        }
    }
    public void close(){
        // Withdraw the heartbeat immediately when a private world opens to LAN or unloads.
        if(world!=null){
            Path marker=root.resolve("active.json");
            try{
                if(Files.isRegularFile(marker,java.nio.file.LinkOption.NOFOLLOW_LINKS)&&Files.size(marker)<=768
                    &&Files.readString(marker).contains("\"world\":\""+world+"\""))Files.deleteIfExists(marker);
            }catch(IOException ignored){/* The heartbeat expires automatically. */}
        }
        world=null;
        inputs.clear();retries=0;
        if(swarm!=null)swarm.close();
        swarm=null;level=null;owner=null;gold=null;rules=Settings.OFF;view=null;failed=false;
    }
}
