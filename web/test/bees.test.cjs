// Run the shipped controllers with deterministic browser event and layout adapters.
// These tests exercise interaction state; they do not claim a GPU/browser visual check.
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),path=require('path');
const dist=path.resolve(__dirname,'../src');
class Element{
 constructor(){this.events={};this.style={setProperty(k,v){this[k]=v}};this.attrs={};this.children=[];this.hidden=false;this.classes=new Set();this.classList={add:n=>this.classes.add(n),remove:n=>this.classes.delete(n),contains:n=>this.classes.has(n),toggle:(n,v)=>{const has=v??!this.classes.has(n);has?this.classes.add(n):this.classes.delete(n);return has;}};this.capture=null;this.scrollLeft=0;}
 addEventListener(n,fn,options={}){(this.events[n]??=[]).push(fn);options.signal?.addEventListener('abort',()=>{this.events[n]=this.events[n].filter(f=>f!==fn);});}
 emit(type,props={}){const e={type,button:0,pointerId:1,pointerType:'mouse',clientX:0,clientY:0,timeStamp:now,preventDefault(){this.prevented=true;},stopPropagation(){},...props};for(const fn of this.events[type]||[])fn(e);return e;}
 setAttribute(n,v){this.attrs[n]=v}removeAttribute(n){delete this.attrs[n]}
 appendChild(e){e.parentElement=this;this.children.push(e)}remove(){this.parentElement.children=this.parentElement.children.filter(e=>e!==this)}setPointerCapture(n){this.capture=n}hasPointerCapture(n){return this.capture===n}releasePointerCapture(){this.capture=null}
 scrollBy(o){this.scrollLeft+=o.left}
}
let now=0,queue=new Map(),seq=0;
const layer=new Element();
const document=new Element();document.createElement=()=>new Element();
const motion=new Element();motion.matches=false;
const ctx={document,matchMedia:()=>motion,performance:{now:()=>now},innerWidth:1440,innerHeight:900,devicePixelRatio:1,TextDecoder,atob:s=>Buffer.from(s,'base64').toString('binary'),requestAnimationFrame:fn=>{queue.set(++seq,fn);return seq},cancelAnimationFrame:id=>queue.delete(id),console,AbortController};ctx.window=new Element();
vm.createContext(ctx);
const source=fs.readFileSync(path.join(dist,'components/bees/scene.js'),'utf8').replace('export function mountBees','function mountBees');
vm.runInContext(source,ctx);
const imageUrl='/assets/bee-cat.png';
ctx.BeeDazzleBees=ctx.mountBees(layer,imageUrl);
const frame=()=>{now+=16;const jobs=[...queue.values()];queue.clear();for(const fn of jobs)fn(now);};
frame();const api=ctx.BeeDazzleBees;assert.equal(layer.children.length,3);assert.equal(api.positions.filter(p=>p.visible).length,3);
for(const button of layer.children){
 const image=button.children[0].children[0];
 assert.equal(image.src,imageUrl);assert.equal(image.alt,'');assert.equal(image.draggable,false);
 assert.match(button.attrs['aria-label'],/^Bee-cat/);
}
const bee=layer.children[0],start={...api.positions[0]};bee.emit('pointerdown',{clientX:start.x,clientY:start.y});assert.equal(bee.capture,1);
bee.emit('pointermove',{clientX:start.x+250,clientY:start.y+120});frame();assert.equal(api.positions[0].x,start.x+250);assert.equal(api.positions[0].y,start.y+120);
bee.emit('pointerup');assert.equal(bee.capture,null);const dropped={...api.positions[0]};for(let i=0;i<40;i++)frame();assert.ok(Math.abs(api.positions[0].x-dropped.x)<=3.01);assert.ok(Math.abs(api.positions[0].y-dropped.y)<=4.01);
bee.emit('pointerdown',{clientX:api.positions[0].x,clientY:api.positions[0].y});bee.emit('pointermove',{clientX:-1000,clientY:-1000});bee.emit('pointerup');frame();assert.ok(api.positions[0].x>=46.5&&api.positions[0].y>=46.5);
ctx.innerWidth=390;ctx.innerHeight=844;ctx.window.emit('resize');frame();assert.equal(api.positions.filter(p=>p.visible).length,2);assert.ok(api.positions[0].x>=29&&api.positions[0].x<=360);
const before=api.positions[0].x;bee.emit('keydown',{key:'ArrowRight',shiftKey:true});frame();assert.ok(Math.abs(api.positions[0].x-before-30)<.1);bee.emit('keydown',{key:'Home'});frame();assert.equal(api.positions[0].placed,false);
api.paused=true;frame();const paused=JSON.stringify(api.positions);for(let i=0;i<20;i++)frame();assert.equal(JSON.stringify(api.positions),paused);
assert.equal(queue.size,0,'Nothing runs per frame: the float is CSS');assert.ok(layer.classes.has('bees-paused'));
ctx.innerWidth=340;ctx.window.emit('resize');frame();assert.ok(api.positions[0].x<=292);
bee.emit('keydown',{key:'ArrowRight'});assert.equal(api.positions[0].placed,true);api.reset();frame();assert.equal(api.positions[0].placed,false);
console.log('Bee checks passed: grab, drag, release, hover at drop, screen edges, mobile resize, keyboard, pause and reset.');


api.dispose();assert.equal(queue.size,0);assert.equal(layer.children.length,0);
assert.ok(Object.values(document.events).every(list=>list.length===0));
assert.ok(Object.values(ctx.window.events).every(list=>list.length===0));
const again=ctx.mountBees(layer,imageUrl);frame();assert.equal(layer.children.length,3);assert.equal(again.positions.filter(b=>b.visible).length,2);again.dispose();assert.equal(layer.children.length,0);assert.equal(queue.size,0);
console.log('Unmount/remount checks passed: animation frames, listeners, handles and mascot images are released.');

const still=ctx.mountBees(layer,imageUrl,true);frame();assert.equal(queue.size,0);
const cat=layer.children[0],original={...still.positions[0]};
cat.emit('pointerdown',{clientX:original.x,clientY:original.y});
cat.emit('pointermove',{clientX:original.x+50,clientY:original.y+80});frame();
cat.emit('keydown',{key:'Escape'});frame();
assert.equal(cat.capture,null);assert.equal(cat.style.zIndex,'');assert.equal(still.positions[0].x,original.x);assert.equal(still.positions[0].y,original.y);
still.paused=false;frame();assert.equal(queue.size,0);assert.equal(layer.classes.has('bees-paused'),false);
cat.children[0].children[0].emit('error');frame();assert.equal(cat.hidden,true);assert.equal(still.positions[0].visible,false);
still.dispose();assert.equal(layer.children.length,0);assert.equal(queue.size,0);
console.log('Bee-cat checks passed: artwork, reduced motion, paused resize, drag cancellation and failed images.');

// Throwing: let go while moving and the bee keeps going, bounces off the window edges and settles.
ctx.innerWidth=1440;ctx.innerHeight=900;
const sky=ctx.mountBees(layer,imageUrl);frame();
const thrown=layer.children[0];
const drag=(button,from,steps,dx,dy)=>{let t=now;button.emit('pointerdown',{clientX:from.x,clientY:from.y,timeStamp:t});for(let i=1;i<=steps;i++)button.emit('pointermove',{clientX:from.x+dx*i,clientY:from.y+dy*i,timeStamp:t+16*i});return t+16*steps;};
let at=drag(thrown,sky.positions[0],3,40,-6);thrown.emit('pointerup',{timeStamp:at+8});
assert.equal(sky.positions[0].flying,true);assert.ok(thrown.classes.has('is-flying'));assert.equal(thrown.capture,null);assert.ok(queue.size>0);
let maxX=0,turned=false,squashed=false,frames=0;
while(sky.positions[0].flying&&frames++<600){const before=sky.positions[0].x;frame();const p=sky.positions[0];maxX=Math.max(maxX,p.x);if(p.x<before)turned=true;if(/scale\(0\.\d+/.test(thrown.style.transform))squashed=true;
 assert.ok(p.x>=49.6&&p.x<=1440-49.6&&p.y>=49.6&&p.y<=900-49.6,'stays inside the window');}
assert.equal(sky.positions[0].flying,false,'settles');assert.ok(frames<300,'settles within a few seconds');
assert.ok(maxX>1300,'reaches the far wall');assert.ok(turned,'bounces back');assert.ok(squashed,'squashes against the wall');
assert.equal(sky.positions[0].placed,true);assert.doesNotMatch(thrown.style.transform,/rotate|scale/);assert.equal(thrown.style.zIndex,'');assert.ok(!thrown.classes.has('is-flying'));
frame();assert.equal(queue.size,0,'nothing runs per frame once it lands');
// Held still before letting go: it is only dropped.
const resting={...sky.positions[0]};at=drag(thrown,resting,3,-20,0);thrown.emit('pointerup',{timeStamp:at+200});assert.equal(sky.positions[0].flying,false);frame();assert.equal(queue.size,0);
// A cancelled gesture never throws.
at=drag(thrown,sky.positions[0],3,-40,0);thrown.emit('pointercancel',{timeStamp:at+4});assert.equal(sky.positions[0].flying,false);
// Caught mid-air: it stops in the hand.
at=drag(thrown,sky.positions[0],3,30,30);thrown.emit('pointerup',{timeStamp:at+4});assert.equal(sky.positions[0].flying,true);for(let i=0;i<5;i++)frame();
const caught={...sky.positions[0]};thrown.emit('pointerdown',{clientX:caught.x,clientY:caught.y});assert.equal(sky.positions[0].flying,false);frame();frame();assert.equal(sky.positions[0].x,caught.x);thrown.emit('pointerup');frame();assert.equal(queue.size,0);
// Reduced motion: no throw, and pausing lands a bee in the air.
at=drag(thrown,sky.positions[0],3,-40,0);thrown.emit('pointerup',{timeStamp:at+4});assert.equal(sky.positions[0].flying,true);
sky.paused=true;assert.equal(sky.positions[0].flying,false);frame();assert.equal(queue.size,0);
at=drag(thrown,sky.positions[0],3,40,0);thrown.emit('pointerup',{timeStamp:at+4});assert.equal(sky.positions[0].flying,false);
sky.paused=false;at=drag(thrown,sky.positions[0],3,-40,10);thrown.emit('pointerup',{timeStamp:at+4});assert.equal(sky.positions[0].flying,true);
sky.dispose();assert.equal(queue.size,0);assert.equal(layer.children.length,0);
console.log('Throw checks passed: fling, wall bounces, squash, settling, held-still drops, cancel, catching, reduced motion and dispose mid-air.');
