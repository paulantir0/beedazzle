#version 300 es
precision highp float;
in vec2 uv;
out vec4 outputColor;
uniform int surfacePass;
uniform vec3 eye,rightV,axisV,upV;
uniform vec2 lens;
uniform vec2 size;
uniform float mirror;
uniform sampler2D sky, frame, record, prior;
uniform float dissolve;
uniform float theAngle;
uniform int deck;
vec3 spinning(vec3 inputRGB,vec2 coord){
    // Intersect the camera ray with the pressing in metres.
    vec3 line=axisV+rightV*(coord.x*lens.x)+upV*(coord.y*lens.y);
    if(line.z>=-.0001)return inputRGB;
    vec3 flatpoint=eye+line*((1.05496-eye.z)/line.z);
    vec2 q=(flatpoint.xy-vec2(-.053,11.571))/.05031;
    float r=length(q);
    if(r>1.008||r<.067)return inputRGB;
    if(flatpoint.y<eye.y&&axisV.y>.06)return inputRGB;
    float a=theAngle;
    vec2 ink=vec2(cos(a)*q.x-sin(a)*q.y,sin(a)*q.x+cos(a)*q.y);
    vec3 dye=texture(record,vec2(.5+.5*ink.x,.5-.5*ink.y)).rgb;
    float lum=.947+.086*q.y-.026*q.x;
    dye=dye*lum+vec3(.057,.041,.038)*exp(-350.*(r-.404)*(r-.404));
    dye*=1.-.31*exp(-6.*dot(q,q));
    return mix(inputRGB,dye,smoothstep(.071,.092,r)*(1.-smoothstep(.991,1.008,r)));
}
uniform vec3 lamps[18];
uniform float iris;
uniform vec2 subject;
uniform float fxaa;
uniform int lightweight;
float Y(vec3 c){return dot(c,vec3(.299,.587,.114));}
// Smooth subpixel shelf and sleeve edges on machines without MSAA.
vec3 edgeFilter(vec2 st,vec3 center){
    vec2 dx=vec2(1./size.x,0.),dy=vec2(0.,1./size.y);
    vec3 left=textureLod(frame,st-dx,0.).rgb;
    vec3 right=textureLod(frame,st+dx,0.).rgb;
    vec3 top=textureLod(frame,st+dy,0.).rgb;
    vec3 bottom=textureLod(frame,st-dy,0.).rgb;
    float g=Y(center),l=Y(left),r=Y(right),u=Y(top),b=Y(bottom);
    float contrast=max(max(l,r),max(u,b))-min(min(l,r),min(u,b));
    float outlier=abs((l+r+u+b)*.25-g);
    float ywt=abs(2.*g-u-b),xwt=abs(2.*g-l-r);
    float weight=xwt/(xwt+ywt+.0001);
    float amt=.18*smoothstep(.048,.31,contrast)+.35*smoothstep(.05,.426,outlier);
    float low=min(min(l,r),min(u,b));
    if(low>.781&&low-g>.269)return .25*(top+bottom+left+right);
    return mix(center,.5*mix(top+bottom,left+right,weight),amt);
}
float sq(float a){return a*a;}
void main(){
    vec2 st=uv;
    vec2 rad=uv*2.-1.;
    if(surfacePass<1){
        vec3 d=axisV+rightV*(rad.x*lens.x)+upV*(rad.y*lens.y);
        d.z*=mirror;
        vec3 c=eye*vec3(1,1,mirror);
        vec3 p=c+d*((36.-c.y)/max(.0001,d.y));
        vec2 q=clamp(vec2(.5+p.x/68.,.5-(p.z-7.24)/38.25),.001,.999);
        vec3 im=texture(sky,q).rgb;
        vec3 warm=pow(im,vec3(1.956,1.923,1.835))*vec3(.759,.809,.833);
        float horizon=smoothstep(.388,.552,q.y);
        warm+=vec3(.047,.011,.016)*exp(-sq((q.y-.459)/.161));
        warm=mix(warm*vec3(.398,.68,.936)+vec3(.006,.076,.134),warm,horizon);
        float screen=smoothstep(.08,.57,d.y);
        vec3 p2=c+d*((22.77-c.y)/max(.001,d.y));
        float skyTint=exp(-sq(p2.x*.08))*exp(-sq((p2.z-4.89)*.451));
        warm+=(vec3(.023,.035,.059)*skyTint+vec3(.023,.016,.009)*exp(-sq((p2.z-1.)*.59)))*screen;
        if(mirror>.5&&d.y>0.01&&lightweight<1){
            float reflected=0.;
            for(int k=0;k<3;k++){
                float delta=float(k)*.48;
                float rise=p2.z-(6.128+delta);
                float drop=abs(p2.x)-4.31-delta;
                reflected+=exp(-sq((rise+.411*drop)*17.7))*exp(-sq((drop-2.91)*.472))*.025;
            }
            warm+=vec3(1.,.71,.574)*reflected;
        }
        float hn=smoothstep(.57,.73,q.y);
        outputColor=vec4(max(vec3(.009,.006,.019),mix(warm,warm*.132,hn)),1.);return;
    }
    vec3 color=textureLod(frame,st,0.).rgb;
    if(fxaa>.01)color=edgeFilter(st,color);
    if(iris>.005){
        float b=.03+min(1.,length((uv-subject)*vec2(size.x/size.y,1.)));
        float amount=smoothstep(.275,.711,b)*iris;
        color=mix(color,textureLod(frame,st,2.16).rgb,amount*.71);
        color*=1.-.196*amount;
    }
    if(deck==2){
        // Shallow focus across the cueing arm and pressing.
        float b=smoothstep(.13,.45,abs(st.y-.495)+.21*abs(st.x-.5));
        color=mix(color,textureLod(frame,st,3.22).rgb,b*.86);
        color+=vec3(.138,.022,.056)*smoothstep(.58,1.,st.y)*(1.-smoothstep(.43,.88,st.x));
    }
    vec3 glow=vec3(0.);
    for(int i=0;i<18;i++){
        vec3 l=lamps[i];
        float z=l.z;
        if(z<.0001)continue;
        vec2 c=st-l.xy;c.x*=size.x/size.y;
        float d=dot(c,c)/(z*z);
        float amount=.045*exp(-d*.209)+.019*exp(-d*.037);
        glow+=vec3(1,.62,.372)*amount;
    }
    vec3 pool=textureLod(frame,st,3.31).rgb;
    float light=smoothstep(.5,.94,dot(pool,vec3(.366,.496,.138)));
    color+=light*pool*.034+glow;
    color=mix(color,vec3(dot(color,vec3(.25,.62,.13))),.077);
    float vig=1.-.163*smoothstep(.294,1.986,dot(rad,rad));
    color*=vig;
    if(deck>0)color=spinning(color,rad);
    if(dissolve>0.)color=mix(color,textureLod(prior,st,0.).rgb,dissolve);
    outputColor=vec4(color,1.);
}
