from pathlib import Path
import math, json, sys
import numpy as np
from math import sin,cos,pi,sqrt,exp
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]
sys.path.insert(0,str(ROOT/'scripts/art'))
from build_companions import MPFB,SYSTEM,MORPHS,material_texture
from luna_face import face_targets, sculpt_face,split_head_material
from makehuman_glb import *
from companion_recipes import style_hair
OUT=HERE.parent
TEX=OUT/'Materials'
TEX.mkdir(exist_ok=True)
obj=read_obj(MPFB/'3dobjs/base.obj')
recipe=[('macrodetails/asian-female-young',.68),('macrodetails/caucasian-female-young',.32),('macrodetails/universal-female-young-averagemuscle-averageweight',.69),('macrodetails/universal-female-young-averagemuscle-minweight',.31),('breast/female-young-averagemuscle-averageweight-maxcup-maxfirmness',.28),('torso/measure-waist-circ-decr',.16),('hip/hip-scale-horiz-incr',.05)]
base=deform(obj['vertices'],[(MPFB/'targets'/f'{name}.target.gz',weight) for name,weight in recipe])
face=dict(face_targets());face.update({'head/head-oval':.54,'nose/nose-scale-vert-decr':.11,'mouth/mouth-angles-up':.15,'mouth/mouth-upperlip-volume-incr':.21,'mouth/mouth-lowerlip-volume-incr':.14,'chin/chin-width-decr':.30,'eyebrows/eyebrows-angle-up':.22,'eyes/l-eye-scale-incr':.14,'eyes/r-eye-scale-incr':.14})
base=sculpt_face(base,MPFB/'targets',reference=obj['vertices'],targets=face.items())
obj['vertices']=base
ids=sorted(obj['groups']['body'])
floor=min(base[i][1] for i in ids)
scale=1.70/(max(base[i][1] for i in ids)-floor)
def metric(p):return (np.array(p)-[0,floor,0])*scale
from fit import shape
from complexion import pigment,tone
points=shape(metric(base))
base=(points/scale+[0,floor,0]).tolist()
obj['vertices']=base
rig=json.loads((MPFB/'rigs/standard/rig.mixamo.json').read_text())['bones']
bones=[k.split(':')[1] for k in rig]
weights=[{} for _ in base]
for name,values in json.loads((MPFB/'rigs/standard/weights.mixamo.json').read_text())['weights'].items():
    joint=list(rig).index(name)
    for index,weight in values:
        if weight>0:weights[int(index)][joint]=weight
pos={};parents={}
for name,bone in rig.items():
    h=bone['head'];indices=h.get('vertex_indices') if h['strategy']=='MEAN' else obj['groups'][h['cube_name']]
    key=name.split(':')[1]
    pos[key]=points[list(indices)].mean(axis=0)
    parents[key]=bone['parent'].split(':')[1] if bone['parent'] else None
shoe=ROOT/'art-sources/makehuman/shoes01/clothes/toigo_stiletto_booties/toigo_stiletto_booties.mhclo'
boot,bw,hidden,header=fit_asset(shoe,base,weights)
bp=metric(boot['vertices'])
if 'measure' in sys.argv:
    print('shoes',bp.min(0),bp.max(0),len(hidden),points[list(hidden)].max(0))
    for k,v in pos.items():
        if not 'Hand' in k: print(k,v.round(4))
    p=points[ids];x,y,z=p.T
    for h in np.arange(.64,1.701,.02):
        sel=p[(abs(y-h)<.012)&(abs(x)<(.18 if h>1.07 else .23))]
        if sel.size: print(round(h,2),sel[:,0].max().round(3),sel[:,2].min().round(3),sel[:,2].max().round(3), np.round([max([c for a,b,c in sel if abs(abs(a)-d)<.018],default=0) for d in (0,.05,.08,.11,.14)],3))
    exit()
from wardrobe import costume
notice='Lin / adult character. Derived from MakeHuman hm08, MPFB and MakeHuman system assets (CC0 1.0), Data Collection AB, Joel Palmius, Jonas Hauquier (2020). Stiletto booties by MRT (CC0). Face fitted from the supplied video. Custom tailoring, jewelry, weave and skeletal animation.'
g=GLB(notice);J=g.json
J['asset'].update(generator='Lin studio',extras={'character':'Lin','units':'metres'})
nodes=J['nodes']
inv=[]
for k in bones:
    v=pos[k];p=parents[k]
    n={'name':k,'translation':(v-pos.get(p,np.zeros(3))).tolist()}
    children=[bones.index(b) for b in bones if parents[b]==k]
    if children:n['children']=children
    nodes.append(n)
    inv.extend([1,0,0,0,0,1,0,0,0,0,1,0,*(-v),1])
J['skins']=[{'name':'Lin','joints':list(range(len(bones))),'skeleton':bones.index('Hips'),'inverseBindMatrices':g.accessor(inv,'MAT4')}]
roots=[bones.index('Hips')]
J.update(scene=0,scenes=[{'nodes':roots}])
def part(name,data,mat):
    m=g.mesh(name,data,mat,[x[0] for x in MORPHS] if data['morphs'] else None)
    nodes.append({'name':name,'mesh':m,'skin':0})
    roots.append(len(nodes)-1)
    return J['meshes'][m]['primitives'][0]
def material(name,color,rough=.5,metal=0,tex=None,alpha=False):
    m=g.material(name,(*color,1.),tex,rough,alpha)
    J['materials'][m]['pbrMetallicRoughness']['metallicFactor']=metal
    return m
def texture(path):
    idx=len(J['images']);J['images'].append({'bufferView':g.blob(Path(path).read_bytes()),'mimeType':'image/png'})
    J['textures'].append({'source':idx,'sampler':0})
    return {'index':len(J['textures'])-1}
hair='ponytail01'
assets=[('Hair',SYSTEM/f'hair/{hair}/{hair}.mhclo'),('Eyes',SYSTEM/'eyes/low-poly/low-poly.mhclo')]
skinFace=material('Reference skin',(1.,1.,1.),.83)
morphs=[target_values(MPFB/'targets/expression/units/asian'/f'{target}.target.gz') for _,target in MORPHS]
for name,path in assets:
    fitted,w,deleted,head=fit_asset(path,base,weights)
    hidden.update(deleted)
    w=[{bones.index('Head'):1.} for _ in w]
    if name=='Hair':
        ma=material('Chestnut',(.21,.138,.094),.62,0,material_texture(path,head),True)
        for i,q in enumerate(fitted['vertices']):
            x,y,z=metric(q)
            tail=np.clip((-.055-z)/.029,0,1)*np.clip((1.623-y)/.075,0,1)
            tail=max(tail,np.clip((1.508-y)/.044,0,1)*np.clip((-.015-z)/.022,0,1))
            q[1]+=tail*(.84*(1.532-y))/scale
            q[2]+=tail*.046/scale
            q[0]+=x*.11*tail/scale
        part(name,mesh_arrays(fitted,w,scale,floor),ma)
    else:
        eye=mesh_arrays(fitted,w,scale,floor)
        tex=np.array(eye['TEXCOORD_0']).reshape(-1,2)
        ctr=np.where(np.array(eye['POSITION'])[::3]>0,.297,.700)
        tex[:,1]=ctr+(tex[:,1]-ctr)*.51-.008
        eye['TEXCOORD_0']=tex.ravel().tolist()
        part(name,eye,material('Iris',(.85,.84,.82),.4,0,SYSTEM/'eyes/materials/brown_eye.png'))
lashPath=SYSTEM/'eyelashes/eyelashes01/eyelashes01.mhclo'
lash,w,_,h=fit_asset(lashPath,base,weights)
ma=material('Lash',(.032,.017,.016),.67,0,material_texture(lashPath,h),True)
J['materials'][ma]['alphaMode']='BLEND'
J['materials'][ma].pop('alphaCutoff')
_,mapping,_=read_mhclo(lashPath)
scales=[1.]*3
for axis,key in enumerate(['x_scale','y_scale','z_scale']):
    if key in h:
        a,b,d=map(float,h[key]);scales[axis]=abs(base[int(a)][axis]-base[int(b)][axis])/d
lashMorphs=[fit_morph(mapping,base,target,scales) for target in morphs]
part('Lashes',mesh_arrays(lash,w,scale,floor,morphs=lashMorphs),ma)
hidden.update(i for i in ids if .59<points[i,1]<1.245 and abs(points[i,0])<.205)
torso,head=split_head_material(mesh_arrays(obj,weights,scale,floor,groups={'body'},deleted=hidden,morphs=morphs))
torso['morphs']=[]
# Clearance beneath the neckline and the hem, away from the exposed silhouette.
bodyPoints=np.array(torso['POSITION']).reshape(-1,3)
x,y,z=bodyPoints.T
garment=(np.clip((1.274-y)/.018,0,1)*np.clip((z-.10)/.034,0,1)*np.clip((.155-abs(x))/.023,0,1)*np.clip((y-1.16)/.05,0,1))
bodyPoints[:,2]-=.015*garment
leg=np.clip((y-.545)/.058,0,1)*np.clip((.675-y)/.055,0,1)*np.clip((.23-abs(x))/.042,0,1)
bodyPoints[:,2]-=(z-.046)*.19*leg
torso['POSITION']=bodyPoints.ravel().tolist()
part('Skin',torso,material('Porcelain',tone,.83))
colors=pigment(head,len(bones))
portrait=part('Portrait',head,skinFace)
portrait['attributes']['COLOR_0']=g.accessor(colors.ravel().tolist(),'VEC3')
from hair import coiffe
coiffe(g,part,material,bones)
shoeMa=material('Patent leather',(.021,.009,.018),.29,.18)
bw=[{bones.index(('Left' if v[0]>0 else 'Right')+'Foot'):1.} if v[1]<.088 else w for v,w in zip(bp,bw)]
part('Boots',mesh_arrays(boot,bw,scale,floor),shoeMa)
costume(g,part,material,texture,points,ids,weights,bones,pos,TEX,obj)
from motion import animate
animate(g,bones,pos,parents,bp)
for m in J['meshes']:
    for p in m['primitives']:
        for index in [p['indices'],*p['attributes'].values(),*(i for t in p.get('targets',[]) for i in t.values())]:
            J['bufferViews'][J['accessors'][index]['bufferView']]['target']=34963 if index==p['indices'] else 34962
g.save(OUT/'Lin.glb')
print('MB',round(len(g.binary)/1e6,2),'triangles',sum(J['accessors'][p['indices']]['count']//3 for m in J['meshes'] for p in m['primitives']))
