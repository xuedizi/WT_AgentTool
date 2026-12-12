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
    save('Satin-Normal.png',.5+.5*u,.5+.5*v,.5+.5*np.sqrt(1-u*u-v*v))
    save('Satin-ORM.png',np.ones_like(a),.365+.058*a*b+.035*silk,.15+.05*a*b)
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
    normal=texture(tex/'Satin-Normal.png');orm=texture(tex/'Satin-ORM.png')
    variants=['Garnet','Midnight','Jade']
    colors=[[.39,.009,.043],[.014,.018,.054],[.006,.175,.136]]
    opts=[]
    for name,color in zip(variants,colors):
        m=material('Satin '+name,color,1.,1.)
        mat=J['materials'][m]
        mat['pbrMetallicRoughness']['metallicRoughnessTexture']=orm
        mat['normalTexture']={**normal,'scale':.48}
        mat['extensions']={'KHR_materials_sheen':{'sheenColorFactor':[.24,.115,.105],'sheenRoughnessFactor':.39}}
        opts.append(m)
    (tex/'Satin.json').write_text(json.dumps({'baseColorLinear':dict(zip(variants,colors)),'normal':'Satin-Normal.png','ORM':'Satin-ORM.png','normalScale':.48,'sheen':mat['extensions']},indent=2))
    J['extensionsUsed']=['KHR_materials_variants','KHR_materials_sheen']
    J['extensions']={'KHR_materials_variants':{'variants':[{'name':x} for x in variants]}}
    gold=material('Champagne gold',(.96,.55,.19),.22,.86)
    black=material('Black velvet',(.012,.006,.013),.53)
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
        p=p[abs(p[:,0])<(.151 if y>1.18 else .207)]
        center=np.array([0,.045])
        support=((p-center)@D.T).max(0)

        radius=((support+.009)/denom).min(1)
        sections.append(radius)
    sections=np.array(sections)
    for i in range(6):
        sections=(np.roll(sections,1,1)+2*sections+np.roll(sections,-1,1))*.25
        sections[1:-1]=.25*(sections[:-2]+2*sections[1:-1]+sections[2:])
    filterids=np.array([i for i in ids if .73<points[i,1]<1.36 and abs(points[i,0])<.208 and not any('Arm' in bones[k] for k in weights[i])])
    def fit(row):
        y=row[:,1].mean()
        pool=filterids[np.abs(points[filterids,1]-max(.765,y))<.115]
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
    top=1.226+.085*np.maximum(0,np.cos(angles))**1.5-.046*np.exp(-(angles/.245)**2)
    bottom=.633+.045*np.sin(angles+.25)+.006*np.cos(7*angles)
    def ring(y,extra=0):
        y=np.broadcast_to(y,(count,));s=(np.maximum(y,.80)-heights[0])/.005
        i=s.astype(int);r=s-i;idx=np.arange(count)
        rad=sections[i,idx]*(1-r)+sections[i+1,idx]*r
        flare=np.clip((.932-y)/.305,0,1.25)**1.8
        rad+=flare*(.066+.012*np.sin(14*angles+3*y)+.006*np.cos(9*angles-6*y)) + extra
        rad+=.0022*np.sin(118*y+2.6*np.sin(angles+.6))*np.exp(-((y-1.008)/.087)**2)
        return np.stack([D[:,0]*rad,y,.045+D[:,1]*rad],1)
    rows=[];ww=[]
    for t in np.linspace(0,1,86):
        row=ring(t*top+(1-t)*bottom);rows.append(row);ww.extend(fit(row))
    rowsDress=np.array(rows);dress.add(rowsDress,ww)
    for h,r in [(top,.0026),(top-.009,.00095),(bottom,.0021),(bottom+.011,.00095),(1.067,.002),(1.029,.002)]:
        row=ring(h,.0025);trim.tube(row,r,fit(row))
    rows=[ring(y,.002) for y in np.linspace(1.029,1.067,9)]
    velvet.add(np.array(rows),sum((fit(row) for row in rows),[]))
    for d in (0,.023):
        row=ring(1.042-(.072+d)*(np.sin(angles+1.1)**2),.005)
        trim.tube(row,.0017,fit(row))
    # Drop earrings and choker with a suspended centre stone.
    h={bones.index('Head'):1};neck={bones.index('Neck'):.8,bones.index('Spine2'):.2}
    for side in (-1,1):
        center=np.array([side*.082,1.529,.044])
        trim.tube(center+np.stack([.011*np.sin(angles),.022*np.cos(angles),.005*np.sin(angles)],1),.0017,h)
        gem.jewel(center+[0,-.024,0],[.006,.011,.006],h)
        gem.jewel(center+[0,.021,0],[.005]*3,h)
    # Fine comb set with three pearl blossoms at the temple.
    for j in range(3):
        pt=np.array([-.078-.005*j,1.637-.008*j,.111-.012*j])
        for a in np.arange(5)*2*pi/5:
            off=np.array([.003*cos(a),.005*sin(a),.004*cos(a)])
            gem.jewel(pt+off,[.0031]*3,h,8)
        trim.jewel(pt+[-.002,0,.002],[.0036]*3,h)
    def band(y):return np.stack([.054*D[:,0],np.full(count,y),.029+.052*D[:,1]],1)
    velvet.add(np.array([band(1.448),band(1.463)]),neck)
    for y in [1.448,1.463]:trim.tube(band(y),.0013,neck)
    trim.jewel([0,1.452,.081],[.009,.009,.005],neck)
    gem.jewel([0,1.437,.081],[.006,.011,.005],neck)
    for y,z,size,bone in [(1.046,ring(1.046)[count//2,2]+.005,.021,'Spine'),(1.258,ring(top)[count//2,2]+.003,.012,'Spine2')]:
        w={bones.index(bone):1}
        a=np.linspace(0,2*pi,8,endpoint=False)
        trim.tube(np.stack([size*np.sin(a),y+size*np.cos(a),np.full(8,z)],1),.0025,w)
        gem.jewel([0,y,z],[size*.43,size*.67,.005],w)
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
    part('Piping',trim.data(),gold);part('Ribbon',velvet.data(),black);part('Gems',gem.data(),pearl)
