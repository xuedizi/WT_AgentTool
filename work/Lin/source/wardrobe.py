import numpy as np
from math import pi,cos,sin,sqrt,exp
from makehuman_glb import mesh_arrays
import struct,zlib,json
# Generate the two seamless data maps for the fabric directly from a periodic weave.
def weave(tex):
    def chunk(k,b):
        return struct.pack('>I',len(b))+k+b+struct.pack('>I',zlib.crc32(k+b))
    n=512
    def save(name,r,g,b):
        rgb=np.clip(np.stack([r,g,b],2)*255+.5,0,255).astype('uint8')
        (tex/name).write_bytes(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',n,n,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(b'\0'+line.tobytes() for line in rgb),9))+chunk(b'IEND',b''))
    y,x=np.indices((n,n))*2*pi/n
    a=np.sin(96*x+24*y);b=np.sin(104*y-8*x)
    silk=np.sin(12*x+1.6*np.sin(y*3))
    u=.105*a+.025*silk;v=.08*b
    save('Jersey-Normal.png',.5+.5*u,.5+.5*v,.5+.5*np.sqrt(1-u*u-v*v))
    save('Jersey-ORM.png',np.ones_like(a),.78+.042*a*b+.022*silk,.02+.01*a*b)
def unit(a):return a/np.linalg.norm(a,axis=-1,keepdims=True).clip(1e-8)
def smooth(x):
    x=np.clip(x,0,1);return x*x*(3-2*x)
class Surface:
    def __init__(self):
        self.mesh={'vertices':[],'uvs':[],'faces':[]};self.weights=[]
    def add(self,grid,w,wrap=True):
        rows,cols,_=grid.shape;v=self.mesh['vertices'];uv=self.mesh['uvs'];f=self.mesh['faces']
        start=len(v);u=len(uv);count=cols+int(wrap)
        v.extend(grid.reshape(-1,3).tolist())
        self.weights.extend([w]*(rows*cols) if isinstance(w,dict) else w)
        for j in range(rows):
            for i in range(count):
                uv.append([i/(count-1),j/(rows-1)])
                if j*i:
                    f.append({'corners':[(start+b*cols+a%cols,u+b*count+a) for a,b in [(i-1,j-1),(i,j-1),(i,j),(i-1,j)]]})
    def tube(self,path,r,w,closed=True,n=8):
        path=np.array(path);t=unit(np.roll(path,-1,0)-np.roll(path,1,0)) if closed else unit(np.gradient(path,axis=0))
        ref=np.eye(3)[np.argmin(np.max(abs(t),axis=0))]
        b=unit(np.cross(t,ref));c=np.cross(b,t)
        a=np.arange(n)*2*pi/n
        grid=path[None]+r*(np.cos(a)[:,None,None]*b[None]+np.sin(a)[:,None,None]*c[None])
        self.add(np.concatenate([grid,grid[:1]]),w if isinstance(w,dict) else w*(n+1),closed)
    def jewel(self,p,r,w,n=12):
        a=np.arange(n)*2*pi/n
        self.add(np.array([np.array(p)+np.array(r)*np.stack([np.sin(a)*cos(b),np.full(n,sin(b)),np.cos(a)*cos(b)],1) for b in np.linspace(-1.56,1.56,9)]),w)
    def data(self):return mesh_arrays(self.mesh,self.weights,1,0)
def costume(g,part,material,texture,points,ids,weights,bones,pos,tex,obj):
    J=g.json;weave(tex)
    normal=texture(tex/'Jersey-Normal.png');orm=texture(tex/'Jersey-ORM.png')
    variants=['Slate','Garnet','Jade']
    colors=[[.039,.043,.081],[.235,.011,.035],[.006,.175,.136]]
    opts=[]
    for name,color in zip(variants,colors):
        m=material('Jersey '+name,color,1.,1.)
        mat=J['materials'][m]
        mat['pbrMetallicRoughness']['metallicRoughnessTexture']=orm
        mat['normalTexture']={**normal,'scale':.48}
        mat['extensions']={'KHR_materials_sheen':{'sheenColorFactor':[.04,.04,.055],'sheenRoughnessFactor':.39}}
        opts.append(m)
    (tex/'Jersey.json').write_text(json.dumps({'baseColorLinear':dict(zip(variants,colors)),'normal':'Jersey-Normal.png','ORM':'Jersey-ORM.png','normalScale':.48,'sheen':mat['extensions']},indent=2))
    J['extensionsUsed']=['KHR_materials_variants','KHR_materials_sheen']
    J['extensions']={'KHR_materials_variants':{'variants':[{'name':x} for x in variants]}}
    gold=material('Champagne gold',(.96,.55,.19),.22,.86)

    pearl=material('Moonstone',(.99,.85,.69),.18,.24)
    dress=Surface();trim=Surface();velvet=Surface();gem=Surface()
    # Intersect horizontal sections with body edges. Build a smooth envelope using support planes.
    edges=set()
    for f in obj['faces']:
        if f['group']!='body':continue
        v=[i for i,_ in f['corners']]
        for i,j in zip(v,v[1:]+v[:1]):
            if points[i,1]>points[j,1]:i,j=j,i
            if points[j,1]>.7 and points[i,1]<1.35:edges.add((i,j))
    a,b=points[np.array(sorted(edges))].transpose(1,0,2)
    count=144;angles=np.arange(count)*2*pi/count-pi
    D=np.stack([np.sin(angles),np.cos(angles)],1)
    denom=(D@D.T).clip(.0001)
    heights=np.arange(.76,1.341,.005)
    sections=[]
    for y in heights:
        idx=(a[:,1]<=y)&(b[:,1]>y)
        p=a[idx];dif=b[idx]-p
        p=(p+dif*((y-p[:,1])/dif[:,1])[:,None])[:,::2]
        p=p[abs(p[:,0])<(.138 if y>1.18 else .201)]
        center=np.array([0,.045])
        support=((p-center)@D.T).max(0)

        radius=((support+.005)/denom).min(1)
        sections.append(radius)
    sections=np.array(sections)
    for i in range(12):
        sections=(np.roll(sections,1,1)+2*sections+np.roll(sections,-1,1))*.25
        sections[1:-1]=.25*(sections[:-2]+2*sections[1:-1]+sections[2:])
    from scipy.ndimage import gaussian_filter1d
    blend=np.clip((1.12-heights)/.11,0,1)[:,None]
    sections+=blend*(gaussian_filter1d(sections,4.5,axis=0)-sections)
    filterids=np.array([i for i in ids if .61<points[i,1]<1.38 and abs(points[i,0])<.208 and not any('Arm' in bones[k] for k in weights[i])])
    def fit(row):
        y=row[:,1].mean()
        pool=filterids[np.abs(points[filterids,1]-max(.665,y))<.115]
        dist=((row[:,None]-points[pool])**2).sum(2)
        ix=np.argpartition(dist,8,axis=1)[:,:8];ww=(.00022+np.take_along_axis(dist,ix,1))**(-1.5)
        out=[]
        for v,sel,vals in zip(row,pool[ix],ww):
            w={}
            for i,c in zip(sel,vals/ww.sum()):
                for k,num in weights[i].items():
                    w[k]=w.get(k,0.)+float(c*num)
            if v[1]<.88:
                mix=min(1,max(0,(.88-v[1])/.12))
                side=np.clip(.5+v[0]*3.65,0,1)
                w={k:x*(1-mix) for k,x in w.items()}
                for k,x in [('Hips',.25),('LeftUpLeg',.75*side),('RightUpLeg',.75*(1-side))]:
                    j=bones.index(k);w[j]=w.get(j,0.)+mix*x
            out.append(w)
        return out
    top=1.25+.024*np.maximum(0,np.cos(angles))**2+.022*np.exp(-((abs(angles)-.80)/.27)**2)
    bottom=.574+.003*np.cos(3*angles)
    def ring(y,extra=0):
        y=np.broadcast_to(y,(count,));s=(np.maximum(y,.80)-heights[0])/.005
        i=s.astype(int);r=s-i;idx=np.arange(count)
        rad=sections[i,idx]*(1-r)+sections[i+1,idx]*r
        flare=np.clip((.932-y)/.305,0,1.25)**1.8
        rad+=.002*np.exp(-((y-1.245)/.033)**2)+flare*(.039+.002*np.sin(10*angles+3*y)) + extra
        rad+=.0018*np.sin(87*y+4.7*np.sin(angles+.6))*np.exp(-((y-1.008)/.087)**2)
        return np.stack([D[:,0]*rad,y,.045+D[:,1]*rad],1)
    rows=[];ww=[]
    for t in np.linspace(0,1,86):
        row=ring(t*top+(1-t)*bottom);rows.append(row);ww.extend(fit(row))
    rowsDress=np.array(rows);dress.add(rowsDress,ww)
    seam=Surface()
    for h,r in [(top,.0017),(bottom,.0019)]:
        row=ring(h,.00045);seam.tube(row,r,fit(row))
    from scipy.interpolate import CubicSpline
    from scipy.spatial import cKDTree
    valid=np.array([i for i in ids if 1.18<points[i,1]<1.48 and abs(points[i,0])<.16])
    tree=cKDTree(points[valid])
    def near(arr):
        ws=[]
        dist,n=tree.query(arr.reshape(-1,3),k=6)
        for d,index in zip(dist,n):
            w={}
            for j,coeff in zip(valid[index],1/(d*d+.00007)):
                for k,t in weights[j].items():w[k]=w.get(k,0)+t*coeff
            ws.append(w)
        return ws
    shoulderEdges=set()
    for face in obj['faces']:
        if face['group']!='body':continue
        v=[i for i,_ in face['corners']]
        for i,j in zip(v,v[1:]+v[:1]):
            if points[i,1]>1.16:shoulderEdges.add(tuple(sorted((i,j))))
    aa,bb=np.array(sorted(shoulderEdges)).T
    strap=Surface()
    for sign in (-1,1):
        # Trace each strap around the upper chest and shoulder using radial intersections.

        columns=[]
        theta=np.linspace(-.55,3.89,72)
        ray=np.stack([np.sin(theta),np.cos(theta)],1)
        for x in sign*.104+np.linspace(-.0095,.0095,11):
            # Intersections between the vertical strap plane and triangular edges.
            ok=(points[aa,0]-x)*(points[bb,0]-x)<0
            a,b=points[aa[ok]],points[bb[ok]]
            cloud=a+(b-a)*((x-a[:,0])/(b[:,0]-a[:,0]))[:,None]
            origin=np.array([1.31,.042])
            cloud=cloud[(cloud[:,1]>1.19)&(cloud[:,1]<1.48),1:]-origin
            normal=np.stack([np.sin(angles),np.cos(angles)],1)
            support=(cloud@normal.T).max(0)
            r=((support+.0045)/(ray@normal.T).clip(.00001)).min(1)
            yz=origin+ray*r[:,None]
            columns.append(np.column_stack([np.full(len(theta),x),yz]))
        grid=np.stack(columns,1)
        for front in [True,False]:
            for j in range(grid.shape[1]):
                c=grid[:,j]

                yEnd=1.266 if front else 1.235
                end=np.where((c[:,1]>yEnd)&(c[:,2]>.045 if front else c[:,2]<.045))[0]
                k=max(5,end.min()) if front else min(len(c)-5,end.max())
                target=ring(yEnd,.0007)
                target=target[target[:,2]>.045 if front else target[:,2]<.045]
                z=np.interp(c[k,0],*target[np.argsort(target[:,0])][:,[0,2]].T)
                if front:c[:k]=np.linspace([c[k,0],yEnd-.002,z],c[k],k+1)[:-1]
                else:c[k+1:]=np.linspace(c[k],[c[k,0],yEnd-.002,z],len(c)-k)[1:]
        strap.add(grid,near(grid),False)
        for j in [0,-1]:seam.tube(grid[:,j],.0013,near(grid[:,j]),False)
    # Silver necklace and pendant.
    silver=material('White gold',(.69,.68,.63),.25,.78)
    silverwork=Surface()
    chain=np.array([[0,1.369,.106],[.024,1.384,.090],[.053,1.406,.066],[.076,1.419,.025],[.069,1.426,-.023],[0,1.434,-.041]])
    path=CubicSpline(np.arange(6),chain,axis=0)(np.linspace(0,5,60))
    chain=np.vstack([path,path[-2:0:-1]*[-1,1,1]])
    silverwork.tube(chain,.00105,near(chain))
    silverwork.jewel([0,1.363,.109],[.005,.007,.004],near(chain[:1])[0])
    jade=material('Aquamarine',(.14,.52,.54),.23,.22)
    stone=Surface();stone.jewel([0,1.362,.113],[.003,.0045,.003],near(chain[:1])[0]);part('Stone',stone.data(),jade)
    # Bracelets on the viewer's left.
    a,b=pos['RightForeArm'],pos['RightHand'];t=unit(b-a);u=unit(np.cross(t,[1,0,0]));v=np.cross(t,u)
    for frac,radius,size,surf in [(.82,.029,.0032,gem),(.65,.034,.0016,trim)]:
        surf.tube(a+(b-a)*frac+radius*(D[:,:1]*u+D[:,1:]*v),size,{bones.index('RightForeArm'):1})
    part('Necklace',silverwork.data(),silver)
    data=dress.data()

    tangent=np.roll(np.array(rowsDress),-1,axis=1)-np.roll(np.array(rowsDress),1,axis=1)
    tangent=np.concatenate([tangent,tangent[:,:1,:]],axis=1).reshape(-1,3)
    lookup={tuple(x):t for x,t in zip(np.concatenate([rowsDress,rowsDress[:,:1,:]],axis=1).reshape(-1,3),tangent)}
    t=np.array([lookup[tuple(x)] for x in np.array(data['POSITION']).reshape(-1,3)])
    n=np.array(data['NORMAL']).reshape(-1,3)
    t=unit(t-n*(t*n).sum(1,keepdims=True))
    p=part('Cocktail',data,opts[0])
    p['attributes']['TANGENT']=g.accessor(np.column_stack([t,-np.ones(len(t))]).ravel().tolist(),'VEC4')
    p['extensions']={'KHR_materials_variants':{'mappings':[{'material':m,'variants':[i]} for i,m in enumerate(opts)]}}
    for name,piece in [('Binding',seam),('Straps',strap)]:
        # These use a plain, colour-matched knit along the bound edges.
        picks=[material(name+' '+n,c,.76) for n,c in zip(variants,colors)]
        prim=part(name,piece.data(),picks[0])
        prim['extensions']=dict(KHR_materials_variants={'mappings':[{'material':m,'variants':[i]} for i,m in enumerate(picks)]})
    part('Bangle',trim.data(),gold);part('Beads',gem.data(),pearl)
