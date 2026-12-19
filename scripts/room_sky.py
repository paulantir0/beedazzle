"""Stillwater. An original, deterministic twilight sky made from geometry and noise.
No inputs, network, external fonts or photographs. Coordinates in scene pixels.
"""
import numpy as np
import skia

W, H = 3072, 1728
EDGE = int(.70 * H)
F = np.float32


def _mix(a, b, u):
    return a + (b-a)*u


def _smooth(x):
    t = np.clip(x, 0., 1.)
    return (3.-2.*t)*t*t


def _noise(rng, x, y, frequency):
    """Cubic-smoothed value noise. World coordinates can be warped freely."""
    a, b = x * frequency[0], y * frequency[1]
    xi = np.floor(a).astype(np.int32)
    yi = np.floor(b).astype(np.int32)
    u, v = _smooth(a - xi.astype(F)), _smooth(b - yi.astype(F))
    data = (rng.random((frequency[1]+9, frequency[0]+9), dtype=F) - .5)*2
    # Warp can extend beyond the edge. Close both ends of the grid smoothly.
    data[-1] = data[0]
    data[:,-1] = data[:,0]
    j, i = yi % (len(data)-1), xi % (data.shape[1]-1)
    return _mix(_mix(data[j,i], data[j,i+1],u),_mix(data[j+1,i],data[j+1,i+1],u),v)


def _sky(rng, pixels):
    x = np.arange(W,dtype=F)[None,:]/W
    y = np.arange(EDGE,dtype=F)[:,None]/H
    palette = [(0,33,37,89),(.12,51,56,121),(.26,88,90,159),
               (.39,141,123,177),(.5,203,154,184),(.573,242,183,185),
               (.62,252,201,190),(.68,214,167,180),(.72,155,124,152)]
    colors = np.asarray(palette,dtype=F)
    for c in range(3):
        pixels[:EDGE,:,c] = np.interp(y, colors[:,0], colors[:,1+c])
    glow = np.exp(-((x-.36)**2/.119+(y-.585)**2/.024))
    rim = np.exp(-((x-.36)**2/.018+(y-.598)**2/.0018))
    amber = np.exp(-((x-.36)**2/.185+(y-.546)**2/.0068))
    side = (x-.39)**2
    for c in range(3):
        pixels[:EDGE,:,c] += amber*[22,14,-8][c]+glow*[24,19,7][c] + rim*[16,15,8][c] - side*[76,47,7][c]
    # Irregular cloud banks with perspective compression near the horizon.
    shear = y+(x-.42)*(.07-.105*y)
    wy = shear+.019*_noise(rng,x,y,(5,9))+.006*_noise(rng,x,shear,(11,26))
    wx = x+.017*_noise(rng,x,y,(8,13))
    wy = wy+.08*_smooth((y-.29)*2.9)
    field = np.zeros_like(glow)
    for freq, weight in [(4,.64),(9,.43),(21,.224),(49,.125),(114,.076),(254,.043),(533,.024)]:
        field += weight*_noise(rng,wx,wy,(freq,freq*3))
    streak = .48*_noise(rng,wx,wy,(26,233))+.26*_noise(rng,x,wy,(87,440))
    coverage = _smooth((field+.055*streak+.08)*1.59)
    haze = 1.-_smooth((y-.48)*4.8)
    light = _smooth((y-.125)*2.15)*haze*(.55+.45*glow)
    margin = np.maximum(0.,coverage-np.roll(coverage,9,axis=0))
    lining = np.maximum(0.,np.roll(coverage,7,axis=0)-coverage)
    for c in range(3):
        pixels[:EDGE,:,c] += haze*coverage*[-46,-37,-33][c]*(.49+.6*y)
        pixels[:EDGE,:,c] += light*(.18+lining*1.6+streak*.21)*[69,30,11][c]*(.6+coverage*.6)
        pixels[:EDGE,:,c] -= margin*haze*[9,8,10][c]
        pixels[:EDGE,:,c] += field*[5,3,6][c]
    for _ in range(114):
        x0,y0 = rng.integers(0,W),rng.integers(0,510)
        pixels[y0,x0] += rng.uniform(22,103)*(1.-y0/610.)


def _lamp(p, x, y, color, radius=4):
    x, y = int(x), int(y)
    r = int(radius*2.4)
    if x<r or y<r or x>=W-r or y>=EDGE-r: return
    q = np.arange(-r,r+1,dtype=F)/radius
    d2 = q[:,None]**2+q[None,:]**2
    p[y-r:y+r+1,x-r:x+r+1] += ((.23*np.exp(-1.8*d2)+.77*np.exp(-15*d2))[...,None]*color)
    p[y,x] += color*.65


def _city(rng,p):
    detail = np.random.default_rng(231716)
    rand, it = rng.random, rng.integers
    amber = np.array([247,156,75],F)
    signal = np.array([243,17,28],F)
    chilly = np.array([165,205,243],F)
    ivory = np.array([251,214,162],F)
    lights = np.stack([ivory,amber,chilly,ivory,ivory,chilly])
    # Behind the buildings are low wooded hills and a thin veil of river mist.
    u=np.arange(W,dtype=F)[None,:]/W
    low = .62-.015*_noise(rng,u,0*u,(8,1))-.006*_noise(rng,u,0*u,(45,1))-.001*_noise(rng,u,0*u,(362,1))
    hill=_smooth((np.arange(EDGE,dtype=F)[:,None]/H-low)*280.)
    for c in range(3):
        p[:EDGE,:,c] = _mix(p[:EDGE,:,c],[172,134,159][c],hill*.67)
    # Distinct depths, each with its own floor pitch, contrast and haze.
    for layer,(w0,w1,base,scale,basecolor) in enumerate([
        (8,25,.643,.74,[158,126,153]),(13,40,.662,1.,[114,96,132]),
        (20,52,.679,1.,[68,63,100]),(19,68,.693,.52,[35,37,66])]):
        x=-18
        while x < W:
            width=int(it(w0,w1))
            px=(x+.5*width)/W
            peak=sum(a*np.exp(-((px-c)/b)**2) for a,b,c in [(.100,.043,.127),(.034,.037,.287),(.112,.060,.56),(.045,.032,.751),(.098,.042,.865)])
            ht=(rng.uniform(.006,.053)+peak*rng.uniform(.19,1.12))*scale
            if layer==2 and any(x<=W*xx<x+width*.78 for xx in (.144,.502,.564,.82,.867)):
                ht=rng.uniform(.123,.16)
            space=sum(np.exp(-((px-center)/size)**2) for center,size in [(.226,.029),(.393,.082),(.67,.041),(.793,.014),(.96,.047)])
            ht=max(.004,ht*(1.-.67*space))
            h=int(ht*H)
            y=int(base*H)-h
            v0,v1=max(0,x),min(W,x+width)
            w=v1-v0
            if w<1:
                x+=width
                continue
            block=p[y:EDGE,v0:v1]
            # Finely divided curtain wall, changing hues and floor-to-floor reflection.
            wall=F(basecolor)+rng.uniform(-11,12)+rng.uniform(-1,1)*F([8,4,-4])
            side=int(rng.uniform(.21,.42)*w)
            near=px>.36
            split=side if near else w-side
            div=np.arange(w)
            facet=div<split if near else div>=split
            tone=np.zeros((w,3),F)
            tone[facet]=[25,15,11] if rand()<.69 else [-12,-9,-6]
            tone+=rng.normal(0,2,(w,1))
            pitch=int(it(3,6))+int(layer>1)
            vert=int(it(3,6))+int(layer>1)
            tone[div%pitch==0]-=F([6,5,5])
            block[:]=wall+tone
            block[::vert]*=.945
            block[0]=wall+F([26,18,15])
            if h>70 and rand()<.65:
                cap=int(it(2,10)); left=int(it(1,max(2,w//3))); right=w-max(1,w//5)
                p[y-cap:y,v0+left:v0+right]=wall
                p[y-cap,v0+left:v0+right]=wall+[28,17,13]
                if h>149 and w>28 and layer>=1:
                    # Lift cores and setbacks vary independently of the street grid.
                    tier=int(detail.integers(3,12))
                    cx=v0+w//2
                    for j in range(int(detail.integers(1,4))):
                        inset=int(w*(.11+.068*j))
                        ytop=y-cap-tier*(j+1)
                        p[ytop:ytop+tier,v0+inset:v1-inset]=wall-[4,3,5]
                        p[ytop:ytop+tier:4,v0+inset+2:v1-inset-1:3]+=chilly*.28
                        p[ytop,v0+inset:v1-inset]=wall+[29,20,14]
                    if detail.random()<.45:
                        p[ytop-10:ytop,cx:cx+1]=wall
                        _lamp(p,cx,ytop-10,signal*.84,6)
                if rand()<.49:
                    p[y-cap-4:y-cap,v0+left+2:v0+left+6]=wall
            # Lit windows are correlated within a floor but vary across floors and towers.
            rows=np.arange(y+min(5,vert),EDGE-2,vert)
            cols=np.arange(v0+1,v1-2,pitch)
            if len(cols) and len(rows):
                mask=rand((len(rows),len(cols)))<rng.uniform(.08,.34)*rng.uniform(.16,2.,(len(rows),1))
                rr,cc=np.nonzero(mask)
                strength=rng.uniform(.27,1.04,(len(rr),1))*[.27,.44,.72,.73][layer]
                tint=lights[it(0,len(lights),size=(len(rows),))][rr]*strength
                yy,xx=rows[rr],cols[cc]
                for j in range(1+int(vert>4)):
                    for i in range(min(pitch-2,3)):
                        block[yy-y+j,xx-v0+i]+=tint*(1.-j*.19)
            if layer>=2 and w>12 and h>46:
                # Vertical ribs and mechanical bands break up the repetition.
                style=detail.integers(0,7)
                if style in (0,1):
                    block[:,2::pitch+1]*=.85
                    block[9::(vert*6)]*=.64
                elif style==2:
                    block[:2,3:-2]+=ivory*.21
                    block[3:4,3:-2]*=.58
                elif style==3:
                    block[:,1:3]+=F([19,11,15])
                    block[::7,1:3]+=F([44,32,18])
                if detail.random()<.22:
                    block[6:8,-8:-3]+=ivory*.44
            if (h>132 and rand()<.56) or rand()<.035:
                rod=v0+w//2
                top=y-int(it(11,42))
                p[top:y,rod]=wall*.79
                p[top+9:y,rod-1:rod+2]=wall*.83
                if h>126:
                    p[top+7:top+8,rod-4:rod+5]=wall
                    p[top+14:top+15,rod-3:rod+4]=wall
                _lamp(p,rod,top,signal*(.44+rand()*.39),4)
            elif h>135 and rand()<.56:
                p[y+1:y+2,v0+2:v1-2]+=chilly*.41
            x+=max(3,int(width*rng.uniform(.71,1.19)))
        start=int((base-.041)*H)
        v=_smooth((np.arange(start,EDGE,dtype=F)-start)[:,None]/(EDGE-start))
        for c in range(3):
            p[start:EDGE,:,c]+=(v*(10+13*np.exp(-((u-.36)/.23)**2))*(1.5-.25*layer))
    shore=EDGE-13
    # Small trees, lit jetties and rooflines at the water's edge.
    for _ in range(145):
        x0=int(detail.integers(15,W-15))
        y0=shore-int(detail.integers(3,18))
        if detail.random()<.32:
            length=detail.integers(10,36)
            p[y0:shore,x0:x0+length]=F([33,35,58])
            p[y0+3:shore:4,x0+2:x0+length:5]+=ivory*detail.uniform(.16,.53)
        else:
            color=F([29,32,51])+detail.uniform(-4,5)
            p[y0:shore,x0:x0+2]=color
            radius=int(detail.integers(4,13))
            for k in range(-radius,radius+1):
                reach=round((radius*radius-k*k)**.5*detail.uniform(.83,1.16))
                p[y0-reach:y0+reach,x0+k]=color+detail.uniform(-2,3)
    p[shore:EDGE]=[32,32,55]
    p[shore:shore+1]=[96,72,81]
    p[EDGE-5:EDGE-4]=[102,77,91]
    for _ in range(41):
        x=int(detail.integers(16,W-15))
        strength=detail.uniform(.27,.8)
        _lamp(p,x,shore-int(detail.integers(2,13)),ivory*strength,5)
    for x in range(9,W-9,14):
        if rand()<.38:continue
        y=EDGE-int(it(8,18))
        p[y:EDGE-4,x]=[40,37,56]
        _lamp(p,x,y,(amber if rand()<.77 else ivory)*rng.uniform(.56,1.3),3)
    for x in range(0,W,8):
        w=int(it(3,21))
        p[EDGE-4:EDGE-2,x:x+w]+=rng.uniform(.11,.8)*(amber if rand()<.66 else chilly)

def _river(rng,p):
    n = H-EDGE
    yy,xx = np.mgrid[:n,:W].astype(F)
    x,y=xx/W,yy/n
    # Short glancing waves near the horizon, larger wave trains in the foreground.
    phase = np.sqrt(y+.023) +.019*_noise(rng,x,y,(12,11))+.005*_noise(rng,x,y,(41,25))
    waves=np.zeros_like(y)
    for nx,ny,s in [(14,76,.35),(33,193,.39),(66,337,.48),(139,533,.35),(250,788,.27),(536,1083,.15)]:
        waves+=_noise(rng,x,phase,(nx,ny))*s
    dx=_noise(rng,x,phase,(90,465))+waves*.38
    tx=np.clip(np.rint(xx+dx*(6.+28.*y)),0,W-1).astype(np.int32)
    ty=np.clip(np.rint(EDGE-1-yy*.845-waves*(24+260.*y)),0,EDGE-1).astype(np.int32)
    mirrored=p[ty,tx]
    near = _smooth(y*.93)
    velum = np.exp(-((x-.36)/.245)**2)
    flecks=(waves+.01)**2
    for i in range(3):
        base=_mix(F([53,51,90][i]),F([22,28,64][i]),near)
        tint = base + (1.-near)*velum*[36,20,19][i]
        p[EDGE:,:,i]=_mix(tint,mirrored[:,:,i],(.425-.23*near))
        p[EDGE:,:,i]+=waves*[17,16,19][i]+flecks*[7,6,4][i]
    for _ in range(183):
        xx=int(rng.integers(12,W-12))
        length=int(min(n,rng.exponential(85)+16))
        color=F([255,138,58] if rng.random()<.65 else [161,175,227])*rng.uniform(.33,1.3)
        for j in range(1,length):
            if rng.random()<.61:continue
            w=int(rng.uniform(1,4+8*j/length))
            pos=int(xx+waves[j,xx]*(3+j*.04))
            p[EDGE+j,max(0,pos-w):pos+w]+=color*(rng.uniform(.13,.72)*(1-j/length)**1.86)
    return p


def _generate():
    rng=np.random.default_rng(867312)
    p=np.empty((H,W,3),F)
    _sky(rng,p)
    _city(rng,p)
    _river(rng,p)
    p+=rng.standard_normal((H,W,1),dtype=F)*.87
    rgba=np.empty((H,W,4),dtype=np.uint8)
    rgba[:,:,:3]=np.clip(p+.5,0,255)
    rgba[:,:,3]=255
    return skia.Image.fromarray(rgba,colorType=skia.ColorType.kRGBA_8888_ColorType,alphaType=skia.AlphaType.kOpaque_AlphaType,copy=True)


def sky_bytes():
    """Return the complete original 3072x1728 WebP used by the room shader."""
    return bytes(_generate().encodeToData(skia.kWEBP,90))


if __name__=='__main__':
    from pathlib import Path
    root=Path(__file__).resolve().parent
    data=sky_bytes()
    (root/'sky.webp').write_bytes(data)
    pic=skia.Image.MakeFromEncoded(data)
    pic.resize(1216,684,skia.SamplingOptions(skia.CubicResampler.Mitchell())).save(str(root/'preview.jpg'),skia.kJPEG,94)
    print(pic.width(),pic.height(),len(data))
