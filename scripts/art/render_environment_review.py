"""Perspective CPU check of the exported authored geometry/albedo. Not WebGL/PBR QA."""
import json,math
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
ROOT=Path(__file__).resolve().parents[2]

def clip_near(poly,eye,forward):
    out=[]
    for a,b in zip(poly,poly[1:]+poly[:1]):
        za=(a[:3]-eye)@forward-.08;zb=(b[:3]-eye)@forward-.08
        if za>=0:out.append(a)
        if (za>=0)!=(zb>=0):out.append(a+(b-a)*za/(za-zb))
    return out

def render(data,surfaces,eye,target,w=1100,h=690):
    eye=np.array(eye);forward=np.array(target)-eye;forward/=np.linalg.norm(forward)
    right=np.cross(forward,[0,1,0]);right/=np.linalg.norm(right);up=np.cross(right,forward)
    basis=np.stack((right,up,forward));f=w/(2*math.tan(math.radians(76)/2))
    pixels=np.zeros((h,w,3));pixels[:]=[.045,.037,.05];depth=np.full((h,w),np.inf)
    textures={name:np.asarray(Image.open(ROOT/f'assets/textures/{name}.png').convert('RGB'))/255. for name in ['walnut','stone','carpet']}
    for original in np.asarray(data).reshape(-1,3,9):
        color='#'+''.join(f'{round(v*255):02x}' for v in original[0,6:9]);d=surfaces[color]
        pos=original[:,:3];norm=original[:,3:6];uv=np.array([[p[0] if abs(n[1])>.5 or abs(n[0])<=.5 else p[2],p[2] if abs(n[1])>.5 else p[1]] for p,n in zip(pos,norm)])
        attributes=np.column_stack((pos,norm,uv));poly=clip_near(list(attributes),eye,forward)
        tint=d.get('tint',color);factor=np.array([int(tint[i:i+2],16)/255. for i in [1,3,5]])
        for k in range(1,len(poly)-1):
            tri=np.array([poly[0],poly[k],poly[k+1]]);camera=(tri[:,:3]-eye)@basis.T
            projected=np.column_stack((w/2+camera[:,0]/camera[:,2]*f,h/2-camera[:,1]/camera[:,2]*f));a,b,c=projected
            lo=np.maximum(np.floor(projected.min(0)).astype(int),[0,0]);hi=np.minimum(np.ceil(projected.max(0)).astype(int),[w-1,h-1])
            if np.any(hi<lo):continue
            den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
            if abs(den)<1e-8:continue
            xx,yy=np.meshgrid(np.arange(lo[0],hi[0]+1)+.5,np.arange(lo[1],hi[1]+1)+.5)
            w0=((b[1]-c[1])*(xx-c[0])+(c[0]-b[0])*(yy-c[1]))/den;w1=((c[1]-a[1])*(xx-c[0])+(a[0]-c[0])*(yy-c[1]))/den
            bary=np.stack((w0,w1,1-w0-w1),-1);reciprocal=bary/camera[:,2];z=1/reciprocal.sum(-1);weights=reciprocal*z[:,:,None]
            region=depth[lo[1]:hi[1]+1,lo[0]:hi[0]+1];mask=(bary.min(-1)>=-1e-7)&(z<region)
            if not mask.any():continue
            attributes=weights@tri;normal=attributes[:,:,3:6];normal/=np.maximum(np.linalg.norm(normal,axis=-1,keepdims=True),1e-8)
            light=np.array([0,3.86,.4])-attributes[:,:,:3];light/=np.maximum(np.linalg.norm(light,axis=-1,keepdims=True),1e-8)
            illumination=.38+.62*np.maximum((normal*light).sum(-1),0)
            rgb=np.broadcast_to(factor,(*xx.shape,3)).copy()
            if 'texture' in d:
                tex=textures[d['texture']];coords=(attributes[:,:,6:8]*d['tiling'])%1;th,tw=tex.shape[:2]
                rgb*=tex[(coords[:,:,1]*(th-1)).astype(int),(coords[:,:,0]*(tw-1)).astype(int)]**2.2
            rgb=np.clip(rgb*illumination[:,:,None],0,1)**(1/2.2)
            if d['kind']=='light':rgb[:]=np.clip(factor*d['emission'],0,1)
            dest=pixels[lo[1]:hi[1]+1,lo[0]:hi[0]+1]
            if d['kind']=='glass':rgb=rgb*.32+dest*.68
            dest[mask]=rgb[mask];region[mask]=z[mask]
    return Image.fromarray((pixels*255).astype('uint8'))

if __name__=='__main__':
    payload=json.loads((ROOT/'art-sources/environment/room-review-mesh.json').read_text())
    image=render(payload['data'],payload['surfaces'],[2.65,1.58,3.0],[-.5,1.80,-2.1]);draw=ImageDraw.Draw(image);draw.rectangle((0,663,1100,690),fill='#17151b');draw.text((12,672),'Actual authored geometry + albedo | CPU diffuse preview | Not WebGL / shadow / PBR acceptance',fill='#e5ded0')
    output=ROOT/'docs/acceptance/evidence/2026-11-19-environment-mesh-review.png';image.save(output);print(output)
