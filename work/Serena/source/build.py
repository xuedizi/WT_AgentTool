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
points=metric(base)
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
notice='Serena / adult character. Derived from MakeHuman hm08, MPFB and MakeHuman system assets (CC0 1.0), Data Collection AB, Joel Palmius, Jonas Hauquier (2020). Stiletto booties by MRT (CC0). Project Luna face atlas previously retouched with OpenAI image generation. Custom tailoring, jewelry, weave and skeletal animation.'
g=GLB(notice);J=g.json
J['asset'].update(generator='Serena studio',extras={'character':'Serena','age':27,'units':'metres'})
nodes=J['nodes']
inv=[]
for k in bones:
    v=pos[k];p=parents[k]
    n={'name':k,'translation':(v-pos.get(p,np.zeros(3))).tolist()}
    children=[bones.index(b) for b in bones if parents[b]==k]
    if children:n['children']=children
    nodes.append(n)
    inv.extend([1,0,0,0,0,1,0,0,0,0,1,0,*(-v),1])
J['skins']=[{'name':'Serena','joints':list(range(len(bones))),'skeleton':bones.index('Hips'),'inverseBindMatrices':g.accessor(inv,'MAT4')}]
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
hair='long01'
assets=[('Hair',SYSTEM/f'hair/{hair}/{hair}.mhclo'),('Eyes',SYSTEM/'eyes/low-poly/low-poly.mhclo'),('Brows',SYSTEM/'eyebrows/eyebrow004/eyebrow004.mhclo'),('Lashes',SYSTEM/'eyelashes/eyelashes01/eyelashes01.mhclo')]
morphs=[target_values(MPFB/'targets/expression/units/asian'/f'{target}.target.gz') for _,target in MORPHS]
for name,path in assets:
    fitted,w,deleted,head=fit_asset(path,base,weights)
    hidden.update(deleted)
    t=material_texture(path,head) if name!='Eyes' else SYSTEM/'eyes/materials/brown_eye.png'
    color={'Hair':(.19,.095,.080),'Eyes':(1.,.96,.94),'Brows':(.24,.14,.12),'Lashes':(.08,.05,.05)}[name]
    ma=material(name,color,.55 if name=='Hair' else .25 if name=='Eyes' else .58,0,t,name!='Eyes')
    morph=None
    if name in ('Lashes','Brows'):
        J['materials'][ma].update(alphaMode='BLEND')
        J['materials'][ma].pop('alphaCutoff',None)
        _,mapping,_=read_mhclo(path)
        scales=[1.]*3
        for axis,key in enumerate(['x_scale','y_scale','z_scale']):
            if key in head:
                a,b,d=map(float,head[key]);scales[axis]=abs(base[int(a)][axis]-base[int(b)][axis])/d
        morph=[fit_morph(mapping,base,target,scales) for target in morphs]
    else:
        w=[{bones.index('Head'):1.} for _ in w]
    if name=='Hair':
        for i,q in enumerate(fitted['vertices']):
            x,y,z=metric(q)
            d=min(1,max(0,(1.56-y)/.16))
            q[0]+=(np.sign(x)*.009*d*sin((1.55-y)*37+14*x)+.001*np.clip((y-1.59)/.084,0,1)+np.sign(x)*.0035*np.clip((y-1.61)/.05,0,1))/scale
            q[1]+=(.003*np.clip((y-1.61)/.065,0,1)+.008*exp(-((x-.007)/.035)**2)*np.clip((y-1.66)/.045,0,1)-.024*d*(cos(x*46)+.32*sin(x*117)))/scale
            q[2]+=(.012*d*cos((1.55-y)*37)-.015*d)/scale
            w[i]={bones.index('Head'):1-.55*d,bones.index('Spine2'):.55*d}
    part(name,mesh_arrays(fitted,w,scale,floor,morphs=morph),ma)
hidden.update(i for i in ids if .745<points[i,1]<1.17 and abs(points[i,0])<.205)
torso,head=split_head_material(mesh_arrays(obj,weights,scale,floor,groups={'body'},deleted=hidden,morphs=morphs))
torso['morphs']=[]
part('Skin',torso,material('Porcelain',(.99,.91,.91),.58,0,ROOT/'art-sources/companions/luna/skin-1k.png'))
portrait=part('Portrait',head,material('Rosewood', (1.,.95,.96),.57,0,ROOT/'art-sources/companions/luna/face-uv-retouched-v2.png'))
x,y,z=np.array(head['POSITION']).reshape(-1,3).T
lip=np.exp(-((y-1.521-.0015*np.cos(x*260))/.009)**4-(x/.023)**4)*np.clip((z-.129)/.013,0,1)
blush=np.exp(-((y-1.55)/.016)**2-((abs(x)-.042)/.021)**2)*np.clip((z-.083)/.03,0,1)
smoke=np.exp(-((y-1.583)/.009)**2-((abs(x)-.032)/.019)**4)*np.clip((z-.094)/.026,0,1)
makeup=np.clip(1-lip[:,None]*[.13,.76,.68]-blush[:,None]*[0,.18,.12]-smoke[:,None]*[.24,.32,.26],.08,1)
portrait['attributes']['COLOR_0']=g.accessor(makeup.ravel().tolist(),'VEC3')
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
g.save(OUT/'Serena.glb')
print('MB',round(len(g.binary)/1e6,2),'triangles',sum(J['accessors'][p['indices']]['count']//3 for m in J['meshes'] for p in m['primitives']))
