/* Original bee mesh, animated directly from its embedded glTF data. */
export function mountBees(canvas, model, initiallyPaused = false) {
const events = new AbortController();
const listen = (target, event, handler) => target.addEventListener(event, handler, { signal: events.signal });
const motion=matchMedia('(prefers-reduced-motion: reduce)');
let paused=initiallyPaused,clock=0,last=performance.now(),raf=0;
const bees=[{id:0,phase:0,turn:-.35},{id:1,phase:.35,turn:1.2},{id:2,phase:.72,turn:.2}];
let activeDrag=null;
const api={get paused(){return paused},set paused(v){paused=!!v;},reset(){for(const bee of bees)bee.placed=false;},get positions(){return bees.map(b=>({x:b.x,y:b.y,placed:!!b.placed,visible:b.visible}));}};

const gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:false,powerPreference:'low-power'});
if(!gl){canvas.hidden=true;return {...api,dispose(){events.abort();}};}
const bytes=new Uint8Array(model),dv=new DataView(bytes.buffer),jsonLength=dv.getUint32(12,true),doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+jsonLength))),binStart=28+jsonLength;
function accessor(id){const a=doc.accessors[id],v=doc.bufferViews[a.bufferView],n={SCALAR:1,VEC3:3,VEC4:4}[a.type],C=a.componentType===5123?Uint16Array:Float32Array;return new C(bytes.buffer,binStart+(v.byteOffset||0)+(a.byteOffset||0),a.count*n);}
function shader(kind,source){const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s;}
const p=gl.createProgram();
gl.attachShader(p,shader(gl.VERTEX_SHADER,'attribute vec3 aPosition;attribute vec3 aNormal;attribute vec3 aColour;uniform mat4 uMVP;uniform mat4 uModel;varying vec3 vN;varying vec3 vC;void main(){gl_Position=uMVP*vec4(aPosition,1.0);vN=mat3(uModel)*aNormal;vC=aColour;}'));
gl.attachShader(p,shader(gl.FRAGMENT_SHADER,'precision highp float;varying vec3 vN;varying vec3 vC;void main(){vec3 n=normalize(vN);float k=max(dot(n,normalize(vec3(-3.0,6.0,5.0))),0.0);float f=max(dot(n,normalize(vec3(4.0,2.0,-3.0))),0.0);vec3 c=vC*(vec3(.54+.17*n.y)+vec3(.61,.57,.48)*k+vec3(.16,.18,.21)*f);vec3 srgb=mix(12.92*c,1.055*pow(max(c,0.0),vec3(1.0/2.4))-.055,step(vec3(.0031308),c));gl_FragColor=vec4(srgb,1.0);}'));
gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('Unable to link bee shaders');gl.useProgram(p);
const loc={};for(const name of ['aPosition','aNormal','aColour'])loc[name]=gl.getAttribLocation(p,name);for(const name of ['uMVP','uModel'])loc[name]=gl.getUniformLocation(p,name);
function buffer(data,target=gl.ARRAY_BUFFER){const b=gl.createBuffer();gl.bindBuffer(target,b);gl.bufferData(target,data,gl.STATIC_DRAW);return b;}
const meshes=doc.meshes.map(mesh=>{const prim=mesh.primitives[0],indices=accessor(prim.indices);return{position:buffer(accessor(prim.attributes.POSITION)),normal:buffer(accessor(prim.attributes.NORMAL)),colour:buffer(accessor(prim.attributes.COLOR_0)),indices:buffer(indices,gl.ELEMENT_ARRAY_BUFFER),count:indices.length};});
function mul(a,b){const out=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++)for(let k=0;k<4;k++)out[c*4+r]+=a[k*4+r]*b[c*4+k];return out;}
function transform(t=[0,0,0],q=[0,0,0,1]){const[x,y,z,w]=q;return new Float32Array([1-2*(y*y+z*z),2*(x*y+z*w),2*(x*z-y*w),0,2*(x*y-z*w),1-2*(x*x+z*z),2*(y*z+x*w),0,2*(x*z+y*w),2*(y*z-x*w),1-2*(x*x+y*y),0,...t,1]);}
function perspective(fov,aspect,n,f){const v=1/Math.tan(fov/2),nf=1/(n-f);return new Float32Array([v/aspect,0,0,0,0,v,0,0,0,0,(f+n)*nf,-1,0,0,2*f*n*nf,0]);}
const norm=v=>{const n=Math.hypot(...v);return v.map(x=>x/n);},cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0);
function lookAt(eye){const z=norm(eye),x=norm(cross([0,1,0],z)),y=cross(z,x);return new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1]);}
const tracks=doc.animations[0].channels.map(c=>{const s=doc.animations[0].samplers[c.sampler];return{node:c.target.node,path:c.target.path,times:accessor(s.input),values:accessor(s.output),size:c.target.path==='rotation'?4:3};});
function sample(track,time){const ts=track.times;let lo=0,hi=ts.length-1;while(lo+1<hi){const m=(lo+hi)>>1;if(ts[m]<=time)lo=m;else hi=m;}const t=(time-ts[lo])/(ts[hi]-ts[lo]),out=[];for(let i=0;i<track.size;i++)out.push(track.values[lo*track.size+i]*(1-t)+track.values[hi*track.size+i]*t);return track.size===4?norm(out):out;}
function bind(buf,location){gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,3,gl.FLOAT,false,0,0);}
const viewProjection=mul(perspective(35*Math.PI/180,1,.01,30),lookAt([1.65,1.15,2.7]));
let width=0,height=0,ratio=1;
function resize(){ratio=Math.min(devicePixelRatio||1,1.7);width=innerWidth;height=innerHeight;const w=Math.round(width*ratio),h=Math.round(height*ratio);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}}
function drawBee(x,y,size,phase,turn){
 const vx=Math.round((x-size/2)*ratio),vy=Math.round((height-y-size/2)*ratio),vs=Math.round(size*ratio);
 gl.viewport(vx,vy,vs,vs);gl.enable(gl.SCISSOR_TEST);gl.scissor(vx,vy,vs,vs);gl.clear(gl.DEPTH_BUFFER_BIT);gl.disable(gl.SCISSOR_TEST);
 const states=doc.nodes.map(n=>({t:n.translation||[0,0,0],q:n.rotation||[0,0,0,1]}));
 for(const track of tracks)states[track.node][track.path==='rotation'?'q':'t']=sample(track,(clock+phase)%2);
 const yaw=turn+Math.sin(clock*.55+phase)*.30,bank=Math.sin(clock*.8+phase)*.09;
 const rotateY=transform([0,0,0],[0,Math.sin(yaw/2),0,Math.cos(yaw/2)]),rotateZ=transform([0,0,0],[0,0,Math.sin(bank/2),Math.cos(bank/2)]);
 const root=mul(mul(rotateZ,rotateY),transform(states[0].t,states[0].q));
 for(let i=1;i<doc.nodes.length;i++){
  const mesh=meshes[doc.nodes[i].mesh],m=mul(root,transform(states[i].t,states[i].q));
  gl.uniformMatrix4fv(loc.uMVP,false,mul(viewProjection,m));gl.uniformMatrix4fv(loc.uModel,false,m);
  bind(mesh.position,loc.aPosition);bind(mesh.normal,loc.aNormal);bind(mesh.colour,loc.aColour);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.indices);gl.drawElements(gl.TRIANGLES,mesh.count,gl.UNSIGNED_SHORT,0);
 }
}
// Separate, small hit areas let the rest of the page keep its normal scrolling and clicks.
const layer=canvas.parentElement;
layer.removeAttribute('aria-hidden');layer.setAttribute('role','group');layer.setAttribute('aria-label','Interactive bees');canvas.setAttribute('aria-hidden','true');
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
function bounds(bee,x,y){const edge=bee.size*.30;return[clamp(x,edge,width-edge),clamp(y,edge,height-edge)];}
function place(bee,x,y){[bee.x,bee.y]=bounds(bee,x,y);bee.u=bee.x/width;bee.v=bee.y/height;bee.placed=true;bee.placedAt=clock;}
function resetBee(bee){bee.placed=false;bee.button.classList.remove('is-dragging');}
bees.forEach(bee=>{
 const button=document.createElement('button');button.type='button';button.className='bee-grab';button.setAttribute('aria-label',`Bee ${bee.id+1}. Drag to move, or use arrow keys. Press Home to reset.`);button.title='Grab me and move me';button.innerHTML='<span class="bee-grab-hint" aria-hidden="true">Drag me</span>';bee.button=button;layer.appendChild(button);
 listen(button,'pointerdown',event=>{
  if(event.button!==0||activeDrag)return;event.preventDefault();event.stopPropagation();
  activeDrag={bee,id:event.pointerId,offsetX:bee.x-event.clientX,offsetY:bee.y-event.clientY,startX:bee.x,startY:bee.y};
  place(bee,bee.x,bee.y);button.setPointerCapture(event.pointerId);button.classList.add('is-dragging');button.style.zIndex='2';
 });
 listen(button,'pointermove',event=>{if(activeDrag?.bee!==bee||event.pointerId!==activeDrag.id)return;event.preventDefault();place(bee,event.clientX+activeDrag.offsetX,event.clientY+activeDrag.offsetY);});
 function release(event){if(activeDrag?.bee!==bee||event.pointerId!==activeDrag.id)return;place(bee,bee.x,bee.y);activeDrag=null;button.classList.remove('is-dragging');button.style.zIndex='';if(button.hasPointerCapture(event.pointerId))button.releasePointerCapture(event.pointerId);}
 listen(button,'pointerup',release);listen(button,'pointercancel',release);listen(button,'lostpointercapture',release);
 listen(button,'keydown',event=>{
  const step=event.shiftKey?30:10;const vectors={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
  if(vectors[event.key]){event.preventDefault();const v=vectors[event.key];place(bee,bee.x+v[0],bee.y+v[1]);}
  if(event.key==='Home'){event.preventDefault();resetBee(bee);}
  if(event.key==='Escape'&&activeDrag?.bee===bee){place(bee,activeDrag.startX,activeDrag.startY);const id=activeDrag.id;activeDrag=null;button.classList.remove('is-dragging');if(button.hasPointerCapture(id))button.releasePointerCapture(id);}
 });
});
function positionBees(){
 const narrow=width<640,drift=clock;
 const defaults=narrow?[
  [width*.11+Math.sin(drift*.42)*15,110+Math.cos(drift*.53)*13,100],
  [width*.87+Math.sin(drift*.32+2)*13,290+Math.cos(drift*.47)*18,88]
 ]:[
  [width*.10+Math.sin(drift*.40)*Math.min(35,width*.025),225+Math.cos(drift*.57)*32,155],
  [width*.88+Math.sin(drift*.31+2)*40,185+Math.cos(drift*.44+1)*25,135],
  [width*.91+Math.sin(drift*.37+4)*25,height*.80+Math.cos(drift*.52+2)*28,104]
 ];
 for(const bee of bees){
  bee.visible=!!defaults[bee.id];bee.button.hidden=!bee.visible;if(!bee.visible)continue;
  const[dx,dy,size]=defaults[bee.id];bee.size=size;
  if(activeDrag?.bee!==bee){
   if(bee.placed){const t=clock-bee.placedAt;[bee.x,bee.y]=bounds(bee,bee.u*width+Math.sin(t*1.1)*3,bee.v*height+Math.sin(t*1.6)*4);}
   else[bee.x,bee.y]=bounds(bee,dx,dy);
  }
  const hit=size*.72;bee.button.style.width=hit+'px';bee.button.style.height=hit+'px';bee.button.style.transform=`translate3d(${bee.x-hit/2}px,${bee.y-hit/2}px,0)`;
 }
}
function render(now){
 const dt=Math.min((now-last)/1000,.05);last=now;if(!paused)clock+=dt;
 resize();gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.useProgram(p);
 positionBees();const ordered=bees.filter(b=>b.visible).sort((a,b)=>(a===activeDrag?.bee?1:0)-(b===activeDrag?.bee?1:0));
 for(const bee of ordered)drawBee(bee.x,bee.y,bee.size,bee.phase,bee.turn);
 raf=requestAnimationFrame(render);
}
listen(document,'visibilitychange',()=>{if(document.hidden)cancelAnimationFrame(raf);else{last=performance.now();raf=requestAnimationFrame(render);}});
listen(canvas,'webglcontextlost',event=>{event.preventDefault();cancelAnimationFrame(raf);canvas.hidden=true;bees.forEach(b=>b.button.hidden=true);});
raf=requestAnimationFrame(render);
return {...api,
 get paused(){return paused},set paused(value){paused=!!value;},
 get positions(){return api.positions;},
 dispose(){
  events.abort();cancelAnimationFrame(raf);activeDrag=null;
  for(const bee of bees)bee.button.remove();
  for(const mesh of meshes)for(const key of ['position','normal','colour','indices'])gl.deleteBuffer(mesh[key]);
  for(const shader of gl.getAttachedShaders(p)||[])gl.deleteShader(shader);
  gl.deleteProgram(p);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 }
};
}
