package app.beedazzle.minecraft;

import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.server.IntegratedServer;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.core.BlockPos;
import net.minecraft.network.chat.Component;
import net.minecraft.world.phys.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.ConcurrentLinkedQueue;

/** Poll only while the game is running. Read input on the render thread and world data on the server thread. */
public final class Client {
    private final AtomicBoolean renderPending=new AtomicBoolean();
    private final AtomicBoolean tickPending=new AtomicBoolean();
    private final ConcurrentLinkedQueue<Game.Change> changes=new ConcurrentLinkedQueue<>();
    private volatile boolean off;
    private record Connected(IntegratedServer server, Game rules) {}
    private volatile Connected active;
    private final java.util.concurrent.atomic.AtomicReference<BlockPos> tap=new java.util.concurrent.atomic.AtomicReference<>();
    private IntegratedServer session;
    private Game game;
    private boolean shortcut,using,welcomed;

    static void start() throws InterruptedException {
        Client c=new Client();
        System.out.println("[BeeDazzle] Java Edition 26.1.2 loaded");
        while(!c.off){
            Minecraft m=Minecraft.getInstance();
            if(m!=null && c.renderPending.compareAndSet(false,true)){
                m.execute(()->{
                    try{c.poll(m);}
                    catch(RuntimeException|LinkageError ex){
                        c.off=true;
                        System.err.println("[BeeDazzle] Controller stopped. "+ex.getClass().getSimpleName());
                    } finally{c.renderPending.set(false);}
                });
            }
            // Schedule game work separately from the render thread. An arrow can travel
            // several chunks between frames when a window is minimized or busy.
            c.serverStep();
            Thread.sleep(c.active!=null?22:180);
        }
    }
    private void poll(Minecraft m){
        IntegratedServer server=m.getSingleplayerServer();
        if(!m.isGameLoadFinished()||server==null||m.level==null||m.player==null||!server.isRunning()||server.isPublished()){
            if(session!=null){
                active=null;
                tickPending.set(false);
                var old=game;
                if(session.isRunning())session.execute(old::close);
                session=null;game=null;
                changes.clear();tap.set(null);welcomed=false;
            }
            shortcut=using=false;
            return;
        }
        if(server!=session){
            game=new Game(m.gameDirectory.toPath());
            session=server;welcomed=false;
            active=new Connected(server,game);
        }
        final Game rules=game;
        Game.View status=rules.view();
        boolean press=InputConstants.isKeyDown(m.getWindow(),InputConstants.KEY_F8);
        if(status!=null&&m.screen==null&&m.getOverlay()==null){
            if(!welcomed){
                m.gui.setOverlayMessage(Component.literal(status.failed()?"BeeDazzle could not open this world's settings":"BeeDazzle   ·   F8 to change the rules"),false);
                welcomed=true;
            }
            if(!status.failed()&&press&&!shortcut)m.setScreen(new Panel());
        } else if(m.screen instanceof Panel&&press&&!shortcut)m.setScreen(null);
        shortcut=press;
        boolean touching=m.screen==null&&(m.options.keyUse.isDown()||m.options.keyAttack.isDown());
        if(touching&&!using&&m.hitResult instanceof BlockHitResult b&&b.getType()==HitResult.Type.BLOCK
                &&m.player.getMainHandItem().isEmpty())tap.set(b.getBlockPos());
        using=touching;
    }
    private void serverStep(){
        final Connected c=active;
        if(c==null||!c.server().isRunning()||!tickPending.compareAndSet(false,true))return;
        c.server().execute(()->{
            try{
                if(c==active)c.rules().tick(c.server(),tap.getAndSet(null),changes.poll());
            }finally{tickPending.set(false);}
        });
    }
    private static Component label(String text){return Component.literal(text);}
    private final class Panel extends Screen {
        private Button gold,bees,reset;
        private Game.View seen;
        Panel(){super(label("BeeDazzle"));}
        private Button add(int top,String name,Runnable run){
            int span=Math.min(278,width-26);
            return addRenderableWidget(Button.builder(label(name),b->run.run()).bounds((width-span)/2,top,span,20).build());
        }
        @Override protected void init(){
            int top=height/2-54;
            gold=add(top,"Gold touch",()->changes.add(Game.Change.GOLD));
            bees=add(top+24,"Bee arrows",()->changes.add(Game.Change.BEES));
            reset=add(top+61,"Restore gold blocks",()->changes.add(Game.Change.RESTORE));
            add(top+102,"Done",this::onClose);
            seen=null;tick();
        }
        @Override public boolean isPauseScreen(){return false;}
        @Override public void tick(){
            Game.View v=game==null?null:game.view();
            if(v==null){onClose();return;}
            if(v.equals(seen))return;
            seen=v;
            gold.setMessage(label("Gold touch     "+(v.settings().gold()?"§eON":"OFF")));
            bees.setMessage(label("Twelve bees on arrow impact     "+(v.settings().bees()?"§eON":"OFF")));
            reset.setMessage(label((v.settings().restore()?"Restoring loaded blocks":"Restore original blocks")+"     "+v.blocks()));
            gold.active=bees.active=!v.failed();reset.active=gold.active&&v.blocks()>0&&!v.settings().restore();
        }
        @Override public void extractRenderState(GuiGraphicsExtractor g,int mx,int my,float t){
            super.extractRenderState(g,mx,my,t);
            g.centeredText(font,"BeeDazzle",width/2,height/2-88,0xffffd66b);
            g.centeredText(font,"Minecraft   /   Java Edition",width/2,height/2-73,0xffe6e6e6);
            String note=seen!=null&&seen.failed()?"Settings unavailable. Changes stopped.":
                seen!=null&&seen.blocks()>=Gold.LIMIT?"Restore some blocks to continue.":
                seen!=null&&seen.settings().restore()?"Visit distant chunks to finish restoring.":"Walk into blocks or tap with an empty hand.";
            g.centeredText(font,note,width/2,height/2+34,0xfff2f2f2);
        }
    }
}
