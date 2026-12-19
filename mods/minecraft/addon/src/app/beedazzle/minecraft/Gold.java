package app.beedazzle.minecraft;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Map;
import java.util.LinkedHashMap;
import net.minecraft.core.BlockPos;
import net.minecraft.core.particles.ParticleTypes;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.*;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.piston.PistonBaseBlock;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.AABB;

/** Touch means physical contact with the player's collision box, or an intentional empty hand tap. */
final class Gold {
    static final int LIMIT=4096;
    private static final int UPDATE=Block.UPDATE_CLIENTS|Block.UPDATE_KNOWN_SHAPE;
    private final Map<BlockPos,BlockState> original=new LinkedHashMap<>();
    private final Path folder;
    private final ServerLevel level;
    private int cursor;
    private final java.util.BitSet dirtyPages=new java.util.BitSet(32);

    Gold(ServerLevel level,Path folder) throws IOException {
        this.level=level; this.folder=folder;
        for(int n=0;n<32;n++)load(n);
    }
    // A walk through thousands of blocks should not rewrite the entire world journal for every step.
    private static int page(BlockPos p){return (p.getX()+p.getY()*11+p.getZ()*19)&31;}
    private Path file(int n){return folder.resolve("gold-"+n+".nbt");}
    private void load(int n) throws IOException {
        Path file=file(n);
        if(Files.notExists(file,java.nio.file.LinkOption.NOFOLLOW_LINKS))return;
        if(!Files.isRegularFile(file,java.nio.file.LinkOption.NOFOLLOW_LINKS)||Files.size(file)>4_194_304)
            throw new IOException("Invalid undo file");
        CompoundTag saved=NbtIo.readCompressed(file,NbtAccounter.create(8L<<20));
        if(!saved.getStringOr("format","").equals("gold/1") || saved.keySet().size()>LIMIT+1)
            throw new IOException("Unreadable gold journal");
        for(String key:saved.keySet()) {
            if(key.equals("format"))continue;
            var block=NbtUtils.readBlockState(BuiltInRegistries.BLOCK,saved.getCompoundOrEmpty(key));
            if(block.isAir()||block.hasBlockEntity()) throw new IOException("Unknown original block");
            BlockPos p=BlockPos.of(Long.parseLong(key));
            if(original.size()>=LIMIT||page(p)!=n||!level.isInWorldBounds(p))throw new IOException("Invalid path entry");
            original.put(p,block);
        }
    }

    private void save() throws IOException {
        for(int n=dirtyPages.nextSetBit(0);n>=0;n=dirtyPages.nextSetBit(n+1)){
            write(n);
            dirtyPages.clear(n);
        }
    }
    private void write(int n) throws IOException {
        Path journal=file(n);
        CompoundTag saved=new CompoundTag();
        saved.putString("format","gold/1");
        original.forEach((pos,state)->{
            if(page(pos)==n)saved.put(Long.toString(pos.asLong()),NbtUtils.writeBlockState(state));
        });
        if(saved.keySet().size()==1){Files.deleteIfExists(journal);return;}
        Path tmp=Files.createTempFile(journal.getParent(),"gold-",".tmp");
        try {
            NbtIo.writeCompressed(saved,tmp);
            Files.move(tmp,journal,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(tmp); }
    }

    int count(){return original.size();}

    private boolean canTouch(BlockState s,BlockPos p,AABB contact){
        // Preserve inventory, paired and technical blocks, portals and occupied space.
        return !s.isAir()&&!s.is(Blocks.GOLD_BLOCK)&&!s.hasBlockEntity()&&s.getFluidState().isEmpty()
            &&s.getDestroySpeed(level,p)>=0&&(s.isCollisionShapeFullBlock(level,p) || safeStep(s,p,contact))
            &&!s.is(Blocks.NETHER_PORTAL)&&!s.is(Blocks.END_PORTAL_FRAME)
            &&!s.is(Blocks.MOVING_PISTON)&&!s.is(Blocks.PISTON_HEAD)
            &&!(s.getBlock() instanceof PistonBaseBlock);
    }

    // Only expand a short floor when it is actually touched. A player standing next
    // to a half slab might be over the empty part. Do not fill a low ceiling either.
    private boolean safeStep(BlockState state, BlockPos pos, AABB contact) {
        var block = state.getBlock();
        if (!(state.is(Blocks.DIRT_PATH) || state.is(Blocks.FARMLAND) || state.is(Blocks.SNOW)
                || block instanceof SlabBlock || block instanceof StairBlock || block instanceof CarpetBlock)) return false;
        if (!level.getBlockState(pos.above()).isAir() || !level.getBlockState(pos.above(2)).isAir()) return false;
        if (contact == null) return true;
        for (var box : state.getCollisionShape(level,pos).toAabbs()) {
            if (box.move(pos).intersects(contact)) return true;
        }
        return false;
    }

    void touch(ServerPlayer player,BlockPos targeted) throws IOException {
        AABB bounds=player.getBoundingBox().inflate(.008);
        Map<BlockPos,BlockState> fresh=new LinkedHashMap<>();
        for(BlockPos p:BlockPos.betweenClosed(BlockPos.containing(bounds.minX,bounds.minY,bounds.minZ),
                BlockPos.containing(bounds.maxX,bounds.maxY,bounds.maxZ))) {
            queue(fresh,p.immutable(),bounds);
        }
        if(targeted!=null&&player.getMainHandItem().isEmpty()&&player.isWithinBlockInteractionRange(targeted,0.0))
            queue(fresh,targeted,null);
        if(fresh.isEmpty())return;
        // Write before changing the world. An unwritable journal leaves all blocks untouched.
        original.putAll(fresh);
        fresh.keySet().forEach(p->dirtyPages.set(page(p)));
        save();
        for(BlockPos p:fresh.keySet()) {
            BlockState to=Blocks.GOLD_BLOCK.defaultBlockState();
            // Give occupants space before expanding a partial floor to a full cube.
            if(!fresh.get(p).isCollisionShapeFullBlock(level,p))Block.pushEntitiesUp(fresh.get(p),to,level,p);
            if(level.setBlock(p,to,UPDATE)){
                level.sendParticles(ParticleTypes.WAX_ON,p.getX()+.5,p.getY()+1.06,p.getZ()+.5,6,.23,.09,.23,.09);
                level.sendParticles(ParticleTypes.END_ROD,p.getX()+.5,p.getY()+1.08,p.getZ()+.5,1,.18,.08,.18,.02);
            }
        }
    }
    private void queue(Map<BlockPos,BlockState> fresh,BlockPos p,AABB contact){
        if(original.size()+fresh.size()>=LIMIT || !level.isInWorldBounds(p)||!level.hasChunkAt(p))return;
        BlockState s=level.getBlockState(p);
        if(canTouch(s,p,contact))fresh.put(p,s);
    }

    // Only replace gold that still exists. Respect a later edit and never load a faraway chunk.
    int restore() throws IOException {
        var keys=new ArrayList<>(original.keySet());
        boolean dirty=false;
        for(int n=0;n<Math.min(96,keys.size());n++){
            var p=keys.get(Math.floorMod(cursor++,keys.size()));
            if(!level.hasChunkAt(p))continue;
            var before=original.get(p);
            if(level.getBlockState(p).is(Blocks.GOLD_BLOCK)&&!level.setBlock(p,before,UPDATE))continue;
            original.remove(p);dirtyPages.set(page(p));dirty=true;
        }
        if(dirty||!dirtyPages.isEmpty())save();
        return count();
    }
}
