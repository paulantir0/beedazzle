#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec4 luminous;
in vec2 uv;
flat in int material;
out vec4 finalColor;
uniform vec3 eye;
uniform vec2 size;
uniform float mirror;
uniform float stampTime;
uniform sampler2D press,plates,walnut,smoke,stone,glaze,artwork,paperTag,discLabel;
uniform float tagReady;
uniform int lightweight;
uniform int playing;
uniform vec4 colors[96];
uniform vec4 rects[96];
uniform float raised;
uniform int trackNumber;
uniform float slide;
uniform float artReady;
uniform float lit,signOn;
uniform vec2 rack;
uniform vec3 jacketFocus;
vec3 srgb(vec3 x){return pow(max(vec3(.0),x),vec3(2.2));}
vec3 tinted(vec3 x){return pow(max(x,vec3(0.)),vec3(.4545));}
vec3 film(vec3 x){
    return tinted(clamp(x*(2.443*x+.045)/(x*(2.08*x+.691)+.171),0.,1.));
}
float sq(float a){return a*a;}
float rim(float p,float t){return exp(-sq(p/t));}
float strip(float p,float c,float w){return clamp((w-abs(p-c))/(fwidth(p)+.0001)+.5,.0,1.);}
float ring(float r,float freq){
    float a=1.-smoothstep(1.25,3.14159,fwidth(r)*freq);
    return .5+.5*sin(freq*r)*a;
}
vec3 plate(int id,vec2 point){
    vec4 uvbox=rects[id];
    return texture(plates,uvbox.xy+vec2(point.x,1.-point.y)*uvbox.zw).rgb;
}
vec3 albumPreview(int id,vec2 c){
    vec2 anchor=vec2(float(id%32),float(id/32));
    return texture(press,(anchor+vec2(c.x,1.-c.y)*.976+.012)/vec2(32.,25.)).rgb;
}
vec3 skyWash(vec3 p){
    return vec3(.026,.04,.123)*smoothstep(6.,14.,p.y);
}
vec3 sheen(vec3 n,vec3 view,vec3 pos,float rough){
    vec3 r=reflect(-view,n);
    float high=max(0.,r.z);
    vec3 litSky=vec3(.068,.093,.18)*max(0.,r.y)*max(0.,.25+r.z);
    vec3 stripColor=vec3(.99,.614,.265);
    float stripGlow=pow(high,21.)*.323+pow(max(0.,abs(r.x)-.124),7.)*.37;
    float center=0.;
    for(int i=0;i<4;i++){
        float f=float(i);
        vec3 d=vec3(.93*(1.-2.*mod(f,2.)),.34+3.24*f,3.21)-pos;
        float q=max(0.,dot(r,normalize(d)));
        center+=pow(q,38./rough)*(.93/(1.+.07*dot(d,d)));
    }
    return litSky+stripColor*(.015+center+stripGlow);
}
void main(){
    int id=material;
    // The baked record doubles as a dark rubber mat until the pressing sits.
    if(playing==0&&id>=45&&id<=47){
        float radial=length(position.xy-vec2(-.053,11.571));
        finalColor=vec4(vec3(.088+.017*cos(radial*925.)),1.);return;
    }
    vec3 n=normalize(normal);
    vec3 p=position;
    vec3 E=eye*vec3(1.,1.,mirror);
    vec3 V=normalize(E-p);
    float d=length(E-p);
    float nv=abs(dot(n,V));
    float fr=pow(1.-min(nv,1.),3.);
    float ao=luminous.w;
    vec3 irr=luminous.xyz;
    vec4 mat=colors[id];
    vec3 color=mat.rgb;
    vec3 shine=vec3(0.);
    vec3 light=.74*irr+vec3(.097,.075,.054)*(.4+.6*ao);
    vec3 outC=vec3(0);
    if(id>=87&&id<=90){
        float k=fract((p.z-1.282)/.649);
        float edge=length(max(abs(p.xz-vec2(0.,2.256))-vec2(2.87,.97),0.));
        float lightStrip=.41+.51*smoothstep(0.,.98,k)+.23*rim(k-.94,.146);
        vec3 light=vec3(1.,.887,.761)*lightStrip+vec3(.054,.056,.102);
        if(id==88){finalColor=vec4(1.,.789,.474,1.);return;}
        if(id==90){
          vec3 ink=texture(artwork,vec2(uv.x,1.-uv.y)).rgb;
          ink=ink*(.75+.17*light)+vec3(.09,.076,.05)*rim(k-.836,.118);
          float border=min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y));
          if(n.y<.9)ink=vec3(.175,.167,.14);
          float rimLight=.089*pow(1.-nv,2.)+.114*rim(border,.005);
          outC=ink+vec3(1.,.889,.714)*rimLight;
          outC*=.72+.28*rack.x;
          outC=mix(outC,vec3(.16,1.,.45),rack.y*(.046+.90*(1.-smoothstep(.008,.02,border))));
          finalColor=vec4(outC,1.);return;
        }
        vec3 grain=texture(walnut,vec2(.156*p.x,.87*p.z)).rgb;
        vec3 wood=grain*vec3(.51,.321,.219)*light;
        if(id==87)wood*=.442;
        if(n.z>.8)wood+=vec3(.118,.078,.038);
        wood+=vec3(.318,.182,.075)*rim(k-.96,.052)*(1.-smoothstep(.0,.17,edge));
        finalColor=vec4(wood,1.);return;
    }
    if(id==6 || id==27 || id==63 || id==64){
        outC=id==6?vec3(1.,.733,.369):id==27?vec3(.05,.962,.385):id==63?vec3(1.,.227,.056):vec3(.71,.85,1.);
        finalColor=vec4(outC,1.);return;
    }
    if(id==12){
        vec3 sphere=mix(vec3(.938,.625,.365),vec3(1.,.926,.842),smoothstep(.0,.91,nv));
        sphere*=.954+.046*clamp(.46-.75*n.z,0.,1.);
        finalColor=vec4(sphere,1.);return;
    }
    if(id==2||id==1){
        if(mirror<0.)discard;
        vec2 st=gl_FragCoord.xy/size;
        vec3 grain=texture(stone,uv*.363).rgb;
        float rough=clamp(.54+grain.r-.317,.24,.935);
        float fresnel=.354+.359*fr;
        vec3 ref=textureLod(glaze,st+.0039*vec2(grain.r-.3,grain.g-.2),1.76+rough*1.49).rgb;
        vec2 z=abs(fract(p.xy/1.25)-.5);
        vec2 aa=max(fwidth(p.xy/1.25),vec2(.0002));
        vec2 seam=clamp((z-.4991)/aa+.5,0.,1.)*min(vec2(1.),.0018/aa);
        float grid=max(seam.x,seam.y);
        vec3 substrate=srgb(grain)*vec3(.61,.731,.968);
        float lamp=rim(p.x,1.16)*(.77+.229*sin(p.y*3.67));
        float skyback=rim(p.x,.777)*smoothstep(-4.,11.,p.y);
        float glowA=0.;
        for(int k=0;k<4;k++){
            float c= k==0?-2.23:k==1?.991:k==2?4.806:8.6;
            glowA+=1.-smoothstep(1.282,1.489,abs(p.y-c));
        }
        float inner=abs(abs(p.x)-1.398);
        vec3 glow=vec3(.006,.287,.031)*rim(inner,.146)*glowA;
        float contact=1.-.69*glowA*smoothstep(1.106,1.438,abs(p.x));
        vec3 raw=substrate*(.42+.33*lamp)+lamp*vec3(.028,.018,.016)+skyback*vec3(.023,.043,.147);
        if(lightweight>0)ref=ref*.41+vec3(.151,.123,.164)+vec3(.176,.265,.496)*skyback;
        raw+=vec3(.042,.021,.009)*(.52+.48*cos(5.714*p.x+1.71*p.y));
        raw*=1.-.638*rim(abs(p.x)-1.59,.353);
        vec3 floorCol=mix(film(raw)*contact,ref,fresnel);
        floorCol+=glow;
        floorCol*=1.-.37*grid;
        finalColor=vec4(id==1?floorCol*.66:floorCol,1.);return;
    }
    if(id==4||id==5||id==7){
        vec3 w1=texture(walnut,uv*vec2(.59,.719)).rgb;
        vec3 w2=texture(smoke,uv*.638).rgb;
        vec3 sampleW=(id==5?w2:w1);
        color=srgb(sampleW)*(id==5?vec3(.361,.183,.114):id==7?vec3(.907,.646,.396):vec3(.613,.363,.21));
        float wb=1.0+.147*cos(p.y*2.081+1.18);
        float edge=.212+.12*max(0.,n.z);
        light=.79*light*wb+vec3(.142,.114,.071)*edge+skyWash(p)*.47;
        light*=mix(vec3(.914,.845,.813),vec3(.36,.33,.483),smoothstep(2.19,5.242,p.z));
        if(p.z>5.64)light+=vec3(.027,.022,.031)+skyWash(p)*.146;
        if(p.z<1.31&&abs(p.x)<2.74){
            float height=1.-smoothstep(.76,1.263,p.z);
            float alcove=rim(abs(p.x)-1.512,.142)*rim(p.z-.358,.38);
            light*=1.-.32*height-.2*alcove;
            shine+=vec3(.018,.012,.007)*rim(p.z-1.188,.008);
        }
        if(n.z<-.88)light*=.671;
        shine=sheen(n,V,p,2.2)*(.006+.097*fr)*(.41+.59*ao);
    }else if(id==13||id==14){
        float high=smoothstep(2.79,3.5,p.z);
        vec3 tex=texture(press,vec2(uv.x,1.-uv.y),-.66).rgb;
        if(rack.x>.5)tex=texture(artwork,clamp((fract(vec2(32.,25.)*vec2(uv.x,1.-uv.y))-.012)/.976,.001,.999)).rgb;
        color=srgb(tex);
        float shelf=fract((p.z-.16)/.448);
        float shelfShade=.41+.39*(1.-smoothstep(.741,.98,shelf));
        if(abs(p.x)>4.2){
            light=vec3(.151,.116,.093)+irr*.694+high*vec3(.032,.029,.025);
            light*=shelfShade+(.08+.142*rim(shelf-.751,.13));
        }else{
            light=(light+vec3(.124,.103,.086))*(p.z<.885?.724:1.056);
            light+=skyWash(p)*.713;
        }
        if(id==14){
            light*=.69;
            color=mix(vec3(.037,.021,.013),color,.86);
        }
        shine=vec3(.051,.031,.017)*fr;
    }else if((id>=15&&id<=26)){
        color*=.613;light*=.61;
        if(p.z>1.13&&p.z<1.31)light+=vec3(.216,.169,.152);
    }else if(rects[id].z>.0){
        vec3 tex=plate(id,uv);
        if(id==47 && playing==1)tex=texture(discLabel,vec2(uv.x,1.-uv.y)).rgb;
        if(id==36||id==37){
            if(id==37&&signOn>.5){
                float edge=min(min(uv.x,1.-uv.x)*4.93,min(uv.y,1.-uv.y));
                tex+=vec3(.014,.118,.025)+vec3(.05,.73,.22)*(1.-smoothstep(.024,.068,edge));
            }
            finalColor=vec4(tex*vec3(1.,.972,.96)+vec3(.022,.008,.0),1.);return;
        }
        color=srgb(tex);
        light+=vec3(.355,.259,.149);
        if(id==51||id==47)light+=vec3(.521,.34,.168);
    }else if((id>=38&&id<=44)||id==60){
        vec3 leaf=mix(vec3(.055,.105,.016),vec3(.018,.077,.027),max(n.z,0.));
        color=(id==38||id==41||id==42||id==60)?leaf:(id>=43?vec3(.059,.026,.0145):vec3(.208,.119,.065));
        light+=vec3(.134,.111,.07);shine=vec3(.036,.046,.017)*fr;
    }else if(id==91||id==92||id==93){
        vec3 large=texture(artwork,vec2(uv.x,1.-uv.y)).rgb;
        vec3 cover=mix(albumPreview(trackNumber,uv),large,artReady);
        if(id==92)cover=vec3(.676,.521,.381);
        if(id==93)cover*=.68;
        vec3 tex=srgb(cover);
        float fc=1.-smoothstep(.027,.488,uv.y);
        float edge1=1.-smoothstep(.0,.011,abs(uv.x-.013));
        float edge2=1.-smoothstep(.0,.008,abs(uv.y-.992));
        float occl=smoothstep(.07,.94,raised);
        vec3 gloss=sheen(n,V,p,3.7);
        color=tex*(1.-.206*edge1+.076*edge2);
        light=mix(vec3(.84,.681,.508),vec3(.956,.82,.712),occl);
        light*=1.-fc*(.69-.571*occl);
        shine=gloss*(.091+.25*fr)+vec3(.019,.011,.004)*edge1;
        if(id==91){
            float h=uv.x-.011+.77*(uv.y-.691)-.57-.189*sin(stampTime*.68);
            shine+=rim(h,.237)*vec3(.025,.017,.009)*(.66+.34*occl);
            if(tagReady>.5){
                vec2 place=tagReady>1.5?vec2(.039,.834):vec2(.039,.039);
                vec2 sticker=(vec2(uv.x,1.-uv.y)-place)/vec2(.296,.102);
                if(all(greaterThanEqual(sticker,vec2(0)))&&all(lessThanEqual(sticker,vec2(1)))){
                    vec3 content=texture(paperTag,sticker).rgb;
                    color=srgb(content);light=vec3(.91,.844,.74);
                }
            }
        }
    }else if(id==94||id==95||id==45||id==46){
        // The same vinyl catches the window as it approaches the spindle.
        bool loose=id>=94;
        vec2 h=loose?(uv-.5)*2.:(p.xy-vec2(-.053,11.571))/.151;
        float a=atan(h.y,h.x);
        float r=length(h);
        if(loose){
            if(r>1.||r<.026)discard;
            if(r<.329){
                finalColor=vec4(texture(discLabel,.5+.5*vec2(h.x,-h.y)/.329).rgb,1.);
                return;
            }
        }
        float cut=ring(r,2182.);
        float land=1.-smoothstep(.701,.713,r)+smoothstep(.721,.732,r);
        float track=ring(r,586.)*land;
        float side=atan(E.x+.053,max(.223,11.571-E.y));
        float ray=pow(abs(cos(a+.197-.53*side)),28.)*.87+pow(abs(sin(a-.33+side*.29)),35.)*.71;
        float wide=pow(max(0.,cos(a-2.524-side*.48)),2.3);
        float other=pow(max(0.,cos(a-.883+side*.53)),4.1);
        float shape=.16+.75*land+.16*track;
        vec3 PVC=vec3(.078,.092,.151)+vec3(.034,.031,.044)*(.36*cut+.18*track)
                 +vec3(.176,.155,.119)*ray*(.35+.38*land+.31*track);
        PVC+=vec3(.427,.335,.244)*wide*smoothstep(.312,1.029,r)*(.787+.213*track);
        PVC+=vec3(.306,.283,.494)*other*pow(r,1.7)*(.761+.239*track);
        PVC+=vec3(.059,.074,.087)*exp(-sq((h.x+.03)/.345))*shape;
        PVC+=vec3(.42,.413,.484)*rim(h.y-.107-.43*h.x,.069)*rim(h.x-.714,.141);
        // Broad window reflection, a narrow strip of brass and a cool fill from the sky.
        float upstage=smoothstep(-.86,.99,h.y);
        PVC+=vec3(.087,.103,.226)*upstage;
        PVC+=vec3(.28,.22,.169)*rim(h.x-.54+.15*h.y,.077)*rim(h.y-.24,.62);
        PVC+=vec3(.074,.086,.117)*rim(r-.97,.023);
        if(r>.976||r<.372)PVC*=.681;
        float shadow=exp(-sq((p.x-.087)/.036)-sq((p.y-11.521)/.057));
        shadow+=.638*exp(-sq((p.x-.088-(p.y-11.531)*.478)/.021)-sq((p.y-11.591)/.089));
        if(loose)PVC*=mix(.53,1.,slide);
        finalColor=vec4(PVC*(1.-.68*shadow),1.);return;
    }else if(mat.w>.27){
        vec3 s=sheen(n,V,p,1.9);
        color*=.48;
        shine=s*mat.rgb*1.12+vec3(.018,.013,.011)*fr;
        light*=.85;
    }else{
        shine=sheen(n,V,p,3.2)*(.005+.038*fr);
        light+=vec3(.084,.063,.048);
    }
    if(id==53||id==54||id==48||id==49||id==52||id==56||id==61||id==71||id==72){
        vec3 ray=reflect(-V,n);
        float top=.22+.21*max(0.,ray.z)+.29*pow(max(0.,ray.y),4.);
        float side=pow(max(0.,dot(ray,normalize(vec3(-.59,.19,.79)))),2.);
        float soft=pow(abs(dot(ray,normalize(vec3(.715,-.366,.93)))),8.);
        vec3 bounce=vec3(1.,.851,.691)*(pow(abs(ray.x),13.)*.216+soft*.129)
                  +vec3(.618,.72,1.)*pow(max(0.,ray.y),5.)*.294;
        if(id==53||id==54||id==48||id==71){
          shine+=mat.rgb*(vec3(.109*top+.045+.36*side)+bounce+.71*pow(soft,5.));
          light*=.78;
        }else{
          shine+=bounce*(.058+.075*fr)+vec3(.011*side);
        }
        if(id==49||id==52||id==61){
          vec2 tray=(p.xy-vec2(-.053,11.571));
          light*=1.-.61*(1.-smoothstep(.164,.19,length(tray)));
          light+=vec3(.087,.13,.245)*smoothstep(-.03,.27,tray.y);
        }
    }
    if(id==49&&p.z>1.021&&p.y>11.31&&p.y<11.797&&abs(p.x)<.283){
        vec2 shift=p.xy-vec2(-.053,11.571);
        float edge=1.-smoothstep(.164,.188,length(shift));
        vec3 steel=vec3(.192,.171,.209);
        steel+=vec3(.186,.118,.083)*smoothstep(-.057,.184,-shift.x)*(.73+.713*shift.y);
        steel+=vec3(.108,.114,.199)*rim(shift.x-.161,.142)*smoothstep(-.096,.153,shift.y);
        steel*=1.-.59*edge-.41*exp(-sq((shift.x-.217)/.042)-sq((shift.y-.121)/.067));
        steel*=1.-.27*exp(-sq((shift.x-.145-shift.y*.53)/.027)-sq((shift.y-.043)/.097));
        finalColor=vec4(steel,1.);return;
    }
    if((id==53||id==54||id==48)&&p.y>11.31&&p.z>1.015&&abs(p.x)<.36){
        vec3 spec=reflect(-V,n);
        float bright=pow(abs(dot(spec,normalize(vec3(.67,0.,.776)))),7.);
        float bounce=pow(max(0.,spec.y),2.);
        float cut=pow(max(0.,.56*spec.x-.833*spec.z),6.);
        vec3 metal=vec3(.167,.151,.157)+vec3(.813,.744,.625)*bright+vec3(.421,.454,.629)*bounce+vec3(.671,.566,.502)*cut;
        metal+=vec3(.61,.546,.416)*rim(spec.y-.26,.126)+vec3(.151,.172,.241)*rim(spec.z+.09,.068);
        if(id==48)metal=mix(metal,vec3(.63,.581,.541),.55);
        finalColor=vec4(metal,1.);return;
    }
    if(p.y>11.265&&p.y<11.874&&abs(p.x)<.73&&p.z<1.021){
        vec2 delta=abs(p.xy-vec2(-.017,11.56))-vec2(.243,.195);
        float edge=length(max(delta,vec2(0.)));
        float contact=(1.-smoothstep(.0,.094,edge))*(1.-smoothstep(.948,1.,p.z));
        light*=1.-.62*contact;
        light*=vec3(.804,.854,.986);
        shine+=vec3(.033,.041,.074)*max(n.z,0.)*(1.-contact);
    }
    if(id==62||id==65){
        color=mix(color,vec3(.065,.054,.079),.147);
        light=vec3(2.31,1.876,1.433);
    }
    vec3 rgb=light*color+shine;
    float dist2hero=length(p-jacketFocus);
    if(p.z<1.2&&p.z>.897&&p.x< -1.27)rgb*=1.-.194*rim(dist2hero,.273);
    if(lit>.01)rgb+=vec3(.042,.027,.005)*lit*rim(dist2hero,.372);
    outC=film(rgb);
    if(id==91||id==93)outC=mix(outC,tinted(color)*vec3(1.,.946,.926),.446);
    if(id!=91&&id!=93){
        outC*=.93+.09*ao;
        outC=pow(outC,vec3(1.049,1.031,1.017));
        if((id==4||id==5||id==7)&&abs(n.z)<.466)outC+=vec3(.015,.012,.009)*rim(n.x,.34)*ao;
    }
    if(rack.y>.5) {
        float edge=max(0.,1.-abs(p.z-1.24)*100.);
        if(id==13)edge=max(edge,1.-smoothstep(.018,.036,min(fract(32.*uv.x),1.-fract(32.*uv.x))));
        if(id==91)edge=max(edge,1.-smoothstep(.018,.036,min(uv.x,1.-uv.x)));
        outC=mix(outC,vec3(.18,1.,.53),.14+.71*edge);
    }
    finalColor=vec4(outC,1.);
}
