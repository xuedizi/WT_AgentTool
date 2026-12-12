"""CPU geometry/material review of actual exported GLBs; NOT Babylon/GPU acceptance.
Optional local art tooling: numpy + Pillow. No web/runtime dependency.
"""
import io,json,struct
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw

ROOT=Path(__file__).resolve().parents[2]
IDS=['luna','iris','coco']

def render(character,width=360,height=480,*,back=False):
    raw=(ROOT/f'assets/characters/{character}.glb').read_bytes();size=struct.unpack_from('<I',raw,12)[0]
    gltf=json.loads(raw[20:20+size]);binary=raw[28+size:]
    def accessor(index):
        a=gltf['accessors'][index];view=gltf['bufferViews'][a['bufferView']]
        dtype={5126:'<f4',5123:'<u2',5125:'<u4'}[a['componentType']];n={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]
        return np.frombuffer(binary,dtype=dtype,count=a['count']*n,offset=view.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,n)
    textures=[]
    for image in gltf['images']:
        v=gltf['bufferViews'][image['bufferView']];textures.append(np.asarray(Image.open(io.BytesIO(binary[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']])).convert('RGBA'))/255.)
    theta=np.deg2rad(160 if back else 16);rotation=np.array([[np.cos(theta),0,-np.sin(theta)],[0,1,0],[np.sin(theta),0,np.cos(theta)]])
    pixels=np.empty((height,width,3));pixels[:]=[.085,.075,.10];depth=np.full((height,width),-np.inf)
    # Bust view focuses on distinct face/hair/dress necklines; neutral exported rest pose.
    scale=height/.92
    for mesh in gltf['meshes']:
        for primitive in mesh['primitives']:
            attrs=primitive['attributes'];positions=accessor(attrs['POSITION'])@rotation.T
            normals=accessor(attrs['NORMAL'])@rotation.T;uv=accessor(attrs['TEXCOORD_0']);indices=accessor(primitive['indices']).reshape(-1,3)
            projected=np.column_stack((positions[:,0]*scale+width/2,(1.79-positions[:,1])*scale,positions[:,2]))
            material=gltf['materials'][primitive['material']];pbr=material['pbrMetallicRoughness'];factor=np.array(pbr['baseColorFactor'],dtype=float)
            texture=None
            if 'baseColorTexture' in pbr:texture=textures[gltf['textures'][pbr['baseColorTexture']['index']]['source']]
            for tri in indices:
                pts=projected[tri];lo=np.maximum(np.floor(pts[:,:2].min(0)).astype(int),[0,0]);hi=np.minimum(np.ceil(pts[:,:2].max(0)).astype(int),[width-1,height-1])
                if np.any(hi<lo):continue
                a,b,c=pts;den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
                if abs(den)<1e-8:continue
                xx,yy=np.meshgrid(np.arange(lo[0],hi[0]+1)+.5,np.arange(lo[1],hi[1]+1)+.5)
                w0=((b[1]-c[1])*(xx-c[0])+(c[0]-b[0])*(yy-c[1]))/den
                w1=((c[1]-a[1])*(xx-c[0])+(a[0]-c[0])*(yy-c[1]))/den;w2=1-w0-w1
                bary=np.stack((w0,w1,w2),axis=-1);z=bary@pts[:,2]
                region=depth[lo[1]:hi[1]+1,lo[0]:hi[0]+1];mask=(bary.min(-1)>=-1e-7)&(z>region)
                if not mask.any():continue
                color=np.broadcast_to(factor,(*xx.shape,4)).copy()
                if texture is not None:
                    coords=np.clip(bary@uv[tri],0,1);th,tw=texture.shape[:2]
                    rgba=texture[np.rint(coords[:,:,1]*(th-1)).astype(int),np.rint(coords[:,:,0]*(tw-1)).astype(int)]
                    color[:,:,:3]*=rgba[:,:,:3]**2.2;color[:,:,3]*=rgba[:,:,3]
                if material.get('alphaMode') in ['MASK','BLEND']:mask&=color[:,:,3]>=material.get('alphaCutoff',.35)
                n=bary@normals[tri];n/=np.maximum(np.linalg.norm(n,axis=-1,keepdims=True),1e-8)
                light=.66+.34*np.clip(n@np.array([-.3,.5,.8124]),0,1)
                rgb=np.clip(color[:,:,:3]*light[:,:,None],0,1)**(1/2.2)
                region[mask]=z[mask];pixels[lo[1]:hi[1]+1,lo[0]:hi[0]+1][mask]=rgb[mask]
    return Image.fromarray((pixels*255).astype('uint8'))

if __name__=='__main__':
    sheet=Image.new('RGB',(1080,530),'#17151b');draw=ImageDraw.Draw(sheet)
    for i,character in enumerate(IDS):
        x,y=(i%3)*360,(i//3)*510;sheet.paste(render(character),(x,y+22));draw.text((x+14,y+6),character.upper(),fill='white')
    draw.text((12,514),'Actual GLB geometry | CPU material review | Neutral rest pose | Not WebGL/mobile acceptance',fill='#cabfae')
    path=ROOT/'docs/acceptance/evidence/companion-mesh-review.png';sheet.save(path);print(path)
