package app.beedazzle.minecraft;

import java.util.*;
import net.minecraft.core.Holder;
import net.minecraft.core.particles.ParticleTypes;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.animal.bee.Bee;
import net.minecraft.world.entity.projectile.arrow.AbstractArrow;
import net.minecraft.world.entity.projectile.arrow.Arrow;
import net.minecraft.world.entity.projectile.arrow.SpectralArrow;
import net.minecraft.world.level.gameevent.*;
import net.minecraft.world.phys.Vec3;

/** Observe vanilla land events. One listener follows the player, one follows each long shot. */
final class Swarm {
    static final int SIZE=12, LIMIT=3, LIFE=66;
    private final ServerLevel level;
    private final ServerPlayer owner;
    private final DynamicGameEventListener<Receiver> nearby;
    private final Map<AbstractArrow,DynamicGameEventListener<Receiver>> shots = new IdentityHashMap<>();
    private final Set<AbstractArrow> seen=Collections.newSetFromMap(new WeakHashMap<>());
    private final Queue<Vec3> pending = new ArrayDeque<>();
    private final Deque<Flight> waves = new ArrayDeque<>();
    private boolean stopped;
    private int hits;

    Swarm(ServerPlayer owner){
        this.owner=owner;
        level=owner.level();
        // A loose arrow can fall out of a target when it breaks. It was fired before
        // this rule was enabled. Do not count a second landing as a fresh shot.
        for(Entity e:level.getAllEntities())if(e instanceof AbstractArrow a)seen.add(a);
        nearby=listen(owner);
    }
    private DynamicGameEventListener<Receiver> listen(Entity source){
        var listener=new DynamicGameEventListener<>(new Receiver(new EntityPositionSource(source,0)));
        listener.add(level);
        return listener;
    }
    private final class Receiver implements GameEventListener {
        private final PositionSource source;
        Receiver(PositionSource source){this.source=source;}
        public PositionSource getListenerSource(){return source;}
        public int getListenerRadius(){return 20;}
        public boolean handleGameEvent(ServerLevel world,Holder<GameEvent> kind,GameEvent.Context context,Vec3 at){
            if(stopped || world!=level || world.getServer().isPublished() ||
                !kind.is(GameEvent.PROJECTILE_LAND) || !(context.sourceEntity() instanceof AbstractArrow a)
                || !(a instanceof Arrow || a instanceof SpectralArrow) || a.getOwner()!=owner || !seen.add(a))return false;
            // Dispatch runs inside the game's entity iteration. Spawn only on the next server step.
            if(pending.size()<LIMIT)pending.add(at);
            return false;
        }
    }

    void tick(){
        nearby.move(level);
        for(var it=shots.entrySet().iterator();it.hasNext();){
            var entry=it.next();
            var a=entry.getKey();
            if(a.isRemoved()||a.level()!=level||seen.contains(a)||a.tickCount>400){
                entry.getValue().remove(level);
                it.remove();
            }else entry.getValue().move(level);
        }
        for(var a:level.getEntitiesOfClass(AbstractArrow.class,owner.getBoundingBox().inflate(22))){
            if(shots.size()>=32)break;
            if(a.tickCount<12&&(a instanceof Arrow||a instanceof SpectralArrow)&&a.getOwner()==owner&&!seen.contains(a))shots.computeIfAbsent(a,this::listen);
        }
        while(!pending.isEmpty()){
            if(waves.size()>=LIMIT)waves.removeFirst().close();
            Flight wave=new Flight(pending.remove());
            waves.add(wave);
            wave.begin();hits++;
        }
        for(var it=waves.iterator();it.hasNext();){
            Flight f=it.next();
            if(!f.step()){f.close();it.remove();}
        }
    }
    int hits(){return hits;}
    int population(){
        int count=0;
        for(var f:waves)for(Bee b:f.bees)if(!b.isRemoved())count++;
        return count;
    }
    void close(){
        stopped=true;
        nearby.remove(level);
        shots.values().forEach(s->s.remove(level));
        for(var wave:waves)wave.close();
        shots.clear();waves.clear();pending.clear();seen.clear();
    }

    // These are real Bee entities with vanilla wings. Keep them out of saves and hives.
    private static final class Visitor extends Bee {
        Visitor(ServerLevel level) {
            super(EntityType.BEE,level);
            setNoAi(true);setNoGravity(true);noPhysics=true;
            setInvulnerable(true);setStayOutOfHiveCountdown(200);setSilent(true);
        }
        @Override public boolean shouldBeSaved(){return false;}
        @Override public boolean isPushable(){return false;}
        @Override public boolean isPickable(){return false;}
        @Override public void tick(){if(tickCount>LIFE+16)discard();else super.tick();}
    }

    private final class Flight {
        final List<Visitor> bees=new ArrayList<>(SIZE);
        final Vec3 origin,normal,tangent;
        int age;
        Flight(Vec3 hit){
            normal=owner.getEyePosition().subtract(hit).multiply(1,0,1).normalize();
            tangent=new Vec3(-normal.z,0,normal.x);
            origin=hit.add(normal.scale(.45)).add(0,.20,0);
        }
        void begin(){
            level.sendParticles(ParticleTypes.WAX_ON,origin.x,origin.y,origin.z,35,.2,.16,.21,.41);
            level.sendParticles(ParticleTypes.END_ROD,origin.x,origin.y,origin.z,12,.15,.17,.19,.085);
            for(int i=0;i<SIZE;i++){
                Visitor bee=new Visitor(level);
                pose(bee,i,true);
                if(level.addFreshEntity(bee))bees.add(bee);
            }
        }
        boolean step(){
            // A busy game can process several server ticks between two scheduled updates.
            // Keep the flight on the entities' own clock, including during catch-up ticks.
            int elapsed = age + 1;
            for (var bee : bees) elapsed = Math.max(elapsed, bee.tickCount);
            age = elapsed;
            if (age >= LIFE || bees.isEmpty()) return false;
            for(int i=0;i<bees.size();i++)pose(bees.get(i),i,false);
            return true;
        }
        void pose(Visitor bee,int i,boolean start){
            if(bee.isRemoved())return;
            double t=age/20.0, a=i*(2*Math.PI/SIZE)+t*1.45+.25*Math.sin(2.5*t+i);
            double fan=.08+.92*(1-Math.pow(Math.max(0,1-t/(.52+i%4*.08)),3));
            double scatter=Math.min(1,Math.max(0,(t-1.33)/1.9));
            double radius=(1.75+.42*Math.sin(i*7.3)+.15*Math.cos(t*3)+scatter)*fan;
            Vec3 p=origin.add(tangent.scale(Math.cos(a)*radius))
                .add(normal.scale(fan*(.98+.72*Math.sin(a*2+i*.28)+scatter)))
                .add(0,fan*(.93+.13*Math.cos(i+t*8)+Math.sin(a)*1.08)+scatter*scatter*4.4,0);
            float yaw=(float)(Math.toDegrees(Math.atan2(-normal.x,normal.z))+62*Math.cos(a));
            if(start){bee.snapTo(p.x,p.y,p.z,yaw,0);bee.setOldPosAndRot();}
            else {bee.setPos(p);bee.setYRot(yaw);}
            bee.setYBodyRot(yaw);bee.setYHeadRot(yaw);
            if(age>1&&(age+i)%6==0)level.sendParticles(ParticleTypes.WAX_ON,p.x,p.y+.14,p.z,1,.04,.04,.04,.054);
        }
        void close(){for(var bee:bees)if(!bee.isRemoved())bee.discard();}
    }
}
