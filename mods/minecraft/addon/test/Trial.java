package app.beedazzle.test;

import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;
import net.minecraft.client.Minecraft;
import net.minecraft.client.main.Main;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.Screenshot;
import net.minecraft.core.BlockPos;
import net.minecraft.server.level.*;
import net.minecraft.world.item.*;
import net.minecraft.world.entity.animal.bee.Bee;
import net.minecraft.world.entity.animal.golem.IronGolem;
import net.minecraft.world.entity.EntityType;
import net.minecraft.world.entity.projectile.arrow.*;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.GameType;
import app.beedazzle.minecraft.Settings;

/** Integration test for a throwaway local world only. Uses real arrows, real block state and actual bees. */
public final class Trial {
    static final Path root=Path.of("").toAbsolutePath().normalize();
    static final Path active=root.resolve("beedazzle/active.json");
    static final BlockPos under=new BlockPos(10,70,0);
    static final BlockPos pathTile=new BlockPos(8,70,0);
    static final BlockPos slab=new BlockPos(7,70,0);
    static final BlockPos locked=new BlockPos(7,71,1);
    static final BlockPos wall=new BlockPos(8,71,1);
    static final BlockPos chest=new BlockPos(12,70,0);
    static final BlockPos extra=new BlockPos(11,70,0);
    static Minecraft client;
    static ServerPlayer player;
    static ServerLevel world;
    static Path cfg;
    static boolean requested;

    static void log(String text){System.out.println("[Trial] "+text);}
    static void check(boolean value,String msg){
        if(!value)throw new AssertionError(msg);
        log("OK "+msg);
    }
    static void send(Runnable r)throws Exception{
        var s=client.getSingleplayerServer();
        s.submit(()->{r.run();return true;}).get(20,TimeUnit.SECONDS);
    }
    static void pause(int ticks)throws Exception{
        var s=client.getSingleplayerServer();
        int start=s.getTickCount();
        for(int i=0;i<1700;i++){
            Thread.sleep(20);
            if(s.getTickCount()>=start+ticks)return;
        }
        throw new AssertionError("game ticks stopped");
    }
    static IronGolem target;
    static void visible()throws Exception{
        int clean=0;
        for(int i=0;i<560;i++){
            boolean ready=client.submit(()->client.level!=null&&client.getOverlay()==null&&client.screen==null).get(40,TimeUnit.SECONDS);
            if(ready&&++clean>=16)return;
            if(!ready)clean=0;
            Thread.sleep(220);
        }
        throw new AssertionError("The game is still covered");
    }
    static void toggle(boolean enable)throws Exception{
        if(Boolean.getBoolean("trial.desktop")){
            Path path=root.resolve(enable?"apply":"undo");
            Files.writeString(path,"1");
            for(int i=0;Files.exists(path)&&i<1200;i++)Thread.sleep(50);
            check(!Files.exists(path),"desktop acknowledged "+path.getFileName());
        }else new Settings(enable,enable,!enable).save(cfg);
    }
    static void panel()throws Exception{
        if(!Boolean.getBoolean("trial.keyboard"))return;
        for(String marker:List.of("open","close")){
            Files.writeString(root.resolve(marker),"1");
            boolean show=marker.equals("open"),ok=false;
            for(int i=0;i<240;i++){
                ok=client.submit(()->show?client.screen!=null&&client.screen.getClass().getSimpleName().equals("Panel"):
                    client.screen==null).get(30,TimeUnit.SECONDS);
                if(ok)break;
                Thread.sleep(100);
            }
            check(ok,"F8 "+marker);
            if(show){Thread.sleep(1050);picture("settings");Thread.sleep(1300);}
        }
    }
    static void picture(String id){
        client.execute(()->Screenshot.takeScreenshot(client.getMainRenderTarget(),im->{
            try(im){im.writeToFile(root.resolve(id+".png"));log("picture "+id);}
            catch(Exception ex){log("capture "+ex.getMessage());}
        }));
    }
    static void aim(int x){
        player.teleportTo(world,x+.5,71,.5,Set.of(),90f,1f,false);
    }
    static void shoot(boolean owned){ shoot(owned,2.65f); }
    static void shoot(boolean owned,float speed){
        Arrow arrow=owned?new Arrow(world,player,new ItemStack(Items.ARROW),new ItemStack(Items.BOW)):
            new Arrow(world,9.9,72.48,.5,new ItemStack(Items.ARROW),new ItemStack(Items.BOW));
        arrow.shoot(-1,0,0,speed,0);
        if(!world.addFreshEntity(arrow))throw new IllegalStateException("arrow failed");
    }
    static int bees(){return world.getEntitiesOfClass(Bee.class,player.getBoundingBox().inflate(40),b->b.isAlive()&&b.isNoAi()).size();}
    static void run()throws Exception{
        Thread.sleep(8300);
        int retries=0;
        while(client==null||!Files.isRegularFile(active)){
            if(++retries>1800)throw new IllegalStateException("No link to an open world");
            Thread.sleep(250);
            client=Minecraft.getInstance();
            if(client==null)continue;
            if(retries%60==0)log("waiting "+(client.screen==null?"none":client.screen.getClass().getSimpleName()));
            if(!requested&&client.isGameLoadFinished()&&client.screen instanceof TitleScreen&&client.getOverlay()==null){
                requested=true;
                client.execute(()->client.createWorldOpenFlows().openWorld("Apiary",client::stop));
            }
        }
        check(client.getSingleplayerServer()!=null&&!client.getSingleplayerServer().isPublished(),"private integrated server");
        check(client.gameDirectory.toPath().toRealPath().equals(root.toRealPath()),"disposable game directory");
        Matcher m=Pattern.compile("\"world\":\"([a-f0-9]{32})\"").matcher(Files.readString(active));
        if(!m.find())throw new AssertionError("malformed active file");
        cfg=root.resolve("beedazzle/worlds").resolve(m.group(1)).resolve("switches.txt");
        visible();
        if(Boolean.getBoolean("trial.reopen")){
            check(Settings.read(cfg).equals(new Settings(true,true,false)),"both settings survived a full relaunch");
            send(()->{
                player=client.getSingleplayerServer().getPlayerList().getPlayers().getFirst();
                world=player.level();
                check(world.getBlockState(under).is(Blocks.GOLD_BLOCK),"gold survived relaunch");
                check(bees()==0,"no saved bees");
                shoot(true);
            });
            pause(20);send(()->check(bees()==12,"impact still active after relaunch"));
            new Settings(false,false,true).save(cfg);
            pause(25);
            send(()->check(world.getBlockState(under).is(Blocks.DIAMOND_BLOCK),"restart retained the original block"));
            Files.writeString(root.resolve("REOPEN"),"PASS\n");log("REOPEN PASS");return;
        }
        Settings.OFF.save(cfg);
        send(()->{
            player=client.getSingleplayerServer().getPlayerList().getPlayers().getFirst();world=player.level();
            player.setGameMode(GameType.CREATIVE);
            for(int x=-4;x<15;x++){
                for(int z=-2;z<3;z++)world.setBlock(new BlockPos(x,70,z),Blocks.OAK_PLANKS.defaultBlockState(),2);
                for(int y=71;y<=75;y++)world.setBlock(new BlockPos(x,y,0),Blocks.AIR.defaultBlockState(),2);
            }
            world.setBlock(under,Blocks.DIAMOND_BLOCK.defaultBlockState(),2);
            world.setBlock(chest,Blocks.CHEST.defaultBlockState(),2);
            world.setBlock(pathTile,Blocks.DIRT_PATH.defaultBlockState(),2);
            world.setBlock(wall,Blocks.BRICKS.defaultBlockState(),2);
            world.setBlock(slab,Blocks.OAK_SLAB.defaultBlockState(),2);
            world.setBlock(locked,Blocks.BEDROCK.defaultBlockState(),2);
            for(int z=-1;z<=1;z++)for(int y=71;y<=73;y++)
                world.setBlock(new BlockPos(-3,y,z),Blocks.TARGET.defaultBlockState(),2);
            aim(10);
        });
        pause(34);
        send(()->{check(world.getBlockState(under).is(Blocks.DIAMOND_BLOCK),"stock underfoot");shoot(true);});
        pause(19);
        send(()->{
            check(bees()==0,"stock arrow produced no bees");
            check(world.getEntitiesOfClass(Arrow.class,player.getBoundingBox().inflate(24)).stream().anyMatch(a->a.getX()<-1),"arrow reached target");
        });
        picture("before");
        toggle(true);
        pause(22);
        send(()->{
            check(world.getBlockState(under).is(Blocks.GOLD_BLOCK),"touch changed an actual block");
            shoot(false);
        });
        pause(18);send(()->{check(bees()==0,"unowned arrow did not trigger");shoot(true);});
        pause(19);send(()->check(bees()==12,"one player arrow spawned twelve bees"));
        picture("swarm");
        pause(12);send(()->check(bees()==12,"no double trigger on resting arrow"));
        pause(63);send(()->{
            check(bees()==0,"visitors expired");
            target=new IronGolem(EntityType.IRON_GOLEM,world);
            target.snapTo(4.5,71,.5,0,0);target.setNoAi(true);
            check(world.addFreshEntity(target),"entity target ready");
            shoot(true);
        });
        pause(19);send(()->{
            check(target.getHealth()<target.getMaxHealth(),"the arrow hit the entity");
            check(bees()==12,"entity impact emitted twelve bees");target.discard();
            for(int x=-3;x>-22;x--)for(int y=71;y<76;y++)
                world.setBlock(new BlockPos(x,y,0),Blocks.AIR.defaultBlockState(),2);
            for(int y=68;y<74;y++)world.setBlock(new BlockPos(-21,y,0),Blocks.TARGET.defaultBlockState(),2);
        });
        pause(60);
        send(()->{
            log("before long shot "+bees()+" bees");
            for (var bee : world.getEntitiesOfClass(Bee.class,player.getBoundingBox().inflate(40))) {
                if (bee.isNoAi()) log("remaining visitor age " + bee.tickCount);
            }
            check(bees()==0,"dislodged old arrows did not produce another swarm");
            shoot(true,3.75f);
        });
        pause(22);send(()->{
            for(var a:world.getEntitiesOfClass(Arrow.class,player.getBoundingBox().inflate(54)))
                if(a.tickCount<40)log("long shot "+a.position()+" bees "+bees());
            check(bees()==12,"arrow beyond player listener range");
            for(int y=71;y<=73;y++)world.setBlock(new BlockPos(-3,y,0),Blocks.TARGET.defaultBlockState(),2);
            aim(11);
        });
        pause(62);
        send(()->{
            check(bees()==0,"long shot cleaned up");
            var arrow = new SpectralArrow(world,player,new ItemStack(Items.SPECTRAL_ARROW),new ItemStack(Items.BOW));
            arrow.shoot(-1,0,0,2.75f,0);
            if(!world.addFreshEntity(arrow))throw new IllegalStateException("spectral arrow failed");
        });
        pause(18);
        send(()->check(bees()==12,"spectral arrow emitted twelve bees"));
        panel();
        pause(12);send(()->{check(world.getBlockState(extra).is(Blocks.GOLD_BLOCK),"new contact tracked");aim(12);});
        pause(16);send(()->{
            check(world.getBlockState(chest).is(Blocks.CHEST),"inventory protected");
            world.setBlock(extra,Blocks.EMERALD_BLOCK.defaultBlockState(),2);
            player.teleportTo(world,8.5,70.9375,.70,Set.of(),90f,1f,false);
        });
        pause(16);send(()->{
            check(world.getBlockState(pathTile).is(Blocks.GOLD_BLOCK),"short dirt path turned to gold");
            check(player.getY()>=70.999,"path lifted the player clear");
            check(world.getBlockState(wall).is(Blocks.GOLD_BLOCK),"side contact with bricks");
            player.teleportTo(world,7.5,70.5,.70,Set.of(),90f,1f,false);
        });
        pause(16);send(()->{
            check(world.getBlockState(slab).is(Blocks.GOLD_BLOCK),"wooden step turned to gold");
            check(player.getY()>=70.999,"no clipping on a half slab");
            check(world.getBlockState(locked).is(Blocks.BEDROCK),"bedrock protected");
        });
        toggle(false);
        pause(24);send(()->{
            check(world.getBlockState(under).is(Blocks.DIAMOND_BLOCK),"restore recovered original");
            check(world.getBlockState(pathTile).is(Blocks.DIRT_PATH),"path height and type restored");
            check(world.getBlockState(wall).is(Blocks.BRICKS),"wall restored");
            check(world.getBlockState(slab).equals(Blocks.OAK_SLAB.defaultBlockState()),"slab restored with original shape");
            check(world.getBlockState(extra).is(Blocks.EMERALD_BLOCK),"restore kept later edits");
            aim(10);
        });
        pause(12);
        send(()->shoot(true));
        pause(20);
        send(()->{
            check(bees()==0,"disabling stopped future impacts");
            check(world.getBlockState(under).is(Blocks.DIAMOND_BLOCK),"gold stayed off");
        });
        check(Settings.OFF.equals(Settings.read(cfg)),"switches persisted");
        new Settings(true,true,false).save(cfg);
        pause(24);
        send(()->check(world.getBlockState(under).is(Blocks.GOLD_BLOCK),"gold re-enabled before restart"));
        log("PASS");
        Files.writeString(root.resolve("RESULT"),"PASS\n");
    }
    public static void main(String[] args)throws Exception{
        if(!Files.isRegularFile(root.resolve(".bee-test-world"))||!root.getFileName().toString().equals("bee-test-instance") ||
            Files.exists(active)|| !Files.isRegularFile(root.resolve("saves/Apiary/level.dat")) ||
            (Boolean.getBoolean("trial.reopen")&&!Files.exists(root.resolve("RESULT"))))throw new IllegalStateException("Use a fresh test instance");
        var driver=new Thread(()->{
            try{run();}
            catch(Throwable t){t.printStackTrace();log("FAILED");}
            finally{if(client!=null)client.execute(client::stop);}
        });
        driver.setDaemon(true);driver.start();
        Main.main(args);
        if(!Files.exists(root.resolve(Boolean.getBoolean("trial.reopen")?"REOPEN":"RESULT")))
            throw new AssertionError("Trial did not complete");
    }
}
