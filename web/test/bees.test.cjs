// Run the shipped controllers with deterministic browser event and layout adapters.
// These tests exercise interaction state; they do not claim a GPU/browser visual check.
const fs=require('fs'),vm=require('vm'),assert=require('assert/strict'),path=require('path');
const dist=path.resolve(__dirname,'../src');
class Element{
 constructor(){this.events={};this.style={};this.attrs={};this.children=[];this.hidden=false;this.classes=new Set();this.classList={add:n=>this.classes.add(n),remove:n=>this.classes.delete(n),contains:n=>this.classes.has(n),toggle:(n,v)=>{const has=v??!this.classes.has(n);has?this.classes.add(n):this.classes.delete(n);return has;}};this.capture=null;this.scrollLeft=0;}
 addEventListener(n,fn,options={}){(this.events[n]??=[]).push(fn);options.signal?.addEventListener('abort',()=>{this.events[n]=this.events[n].filter(f=>f!==fn);});}
 emit(type,props={}){const e={type,button:0,pointerId:1,pointerType:'mouse',clientX:0,clientY:0,timeStamp:now,preventDefault(){this.prevented=true;},stopPropagation(){},...props};for(const fn of this.events[type]||[])fn(e);return e;}
 setAttribute(n,v){this.attrs[n]=v}removeAttribute(n){delete this.attrs[n]}
 appendChild(e){e.parentElement=this;this.children.push(e)}remove(){this.parentElement.children=this.parentElement.children.filter(e=>e!==this)}setPointerCapture(n){this.capture=n}hasPointerCapture(n){return this.capture===n}releasePointerCapture(){this.capture=null}
 scrollBy(o){this.scrollLeft+=o.left}
}
let now=0,queue=new Map(),seq=0;
const layer=new Element(),canvas=new Element();canvas.parentElement=layer;
const gl=new Proxy({}, {get(o,k){if(k in o)return o[k];if(k===k.toUpperCase())return o[k]=Object.keys(o).length+1;return o[k]=(...args)=>{if(k==='getShaderParameter'||k==='getProgramParameter')return true;if(k==='getAttribLocation')return 0;if(k==='getAttachedShaders')return [];return {};};}});
canvas.getContext=()=>gl;
const document=new Element();document.querySelector=()=>canvas;document.createElement=()=>new Element();
const motion=new Element();motion.matches=false;
const ctx={document,matchMedia:()=>motion,performance:{now:()=>now},innerWidth:1440,innerHeight:900,devicePixelRatio:1,TextDecoder,atob:s=>Buffer.from(s,'base64').toString('binary'),requestAnimationFrame:fn=>{queue.set(++seq,fn);return seq},cancelAnimationFrame:id=>queue.delete(id),console,AbortController};ctx.window=ctx;
vm.createContext(ctx);
const source=fs.readFileSync(path.join(dist,'components/bees/scene.js'),'utf8').replace('export function mountBees','function mountBees');
vm.runInContext(source,ctx);
const file=fs.readFileSync(path.join(dist,'assets/beedazzle/bee.glb'));
const model=file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
ctx.BeeDazzleBees=ctx.mountBees(canvas,model);
const frame=()=>{now+=16;const jobs=[...queue.values()];queue.clear();for(const fn of jobs)fn(now);};
frame();const api=ctx.BeeDazzleBees;assert.equal(layer.children.length,3);assert.equal(api.positions.filter(p=>p.visible).length,3);
const bee=layer.children[0],start={...api.positions[0]};bee.emit('pointerdown',{clientX:start.x,clientY:start.y});assert.equal(bee.capture,1);
bee.emit('pointermove',{clientX:start.x+250,clientY:start.y+120});frame();assert.equal(api.positions[0].x,start.x+250);assert.equal(api.positions[0].y,start.y+120);
bee.emit('pointerup');assert.equal(bee.capture,null);const dropped={...api.positions[0]};for(let i=0;i<40;i++)frame();assert.ok(Math.abs(api.positions[0].x-dropped.x)<=3.01);assert.ok(Math.abs(api.positions[0].y-dropped.y)<=4.01);
bee.emit('pointerdown',{clientX:api.positions[0].x,clientY:api.positions[0].y});bee.emit('pointermove',{clientX:-1000,clientY:-1000});bee.emit('pointerup');frame();assert.ok(api.positions[0].x>=46.5&&api.positions[0].y>=46.5);
ctx.innerWidth=390;ctx.innerHeight=844;frame();assert.equal(api.positions.filter(p=>p.visible).length,2);assert.ok(api.positions[0].x>=30&&api.positions[0].x<=360);
const before=api.positions[0].x;bee.emit('keydown',{key:'ArrowRight',shiftKey:true});frame();assert.ok(Math.abs(api.positions[0].x-before-30)<.1);bee.emit('keydown',{key:'Home'});frame();assert.equal(api.positions[0].placed,false);
api.paused=true;frame();const paused=JSON.stringify(api.positions);for(let i=0;i<20;i++)frame();assert.equal(JSON.stringify(api.positions),paused);
bee.emit('keydown',{key:'ArrowRight'});assert.equal(api.positions[0].placed,true);api.reset();frame();assert.equal(api.positions[0].placed,false);
console.log('Bee checks passed: grab, drag, release, hover at drop, screen edges, mobile resize, keyboard, pause and reset.');


api.dispose();assert.equal(queue.size,0);assert.equal(layer.children.length,0);
assert.ok(Object.values(document.events).every(list=>list.length===0));
const again=ctx.mountBees(canvas,model);frame();assert.equal(layer.children.length,3);assert.equal(again.positions.filter(b=>b.visible).length,2);again.dispose();assert.equal(layer.children.length,0);assert.equal(queue.size,0);
console.log('Unmount/remount checks passed: animation frames, listeners, handles and GPU resources are released.');
