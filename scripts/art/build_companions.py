"""Build three editable MakeHuman-based business models from pinned, local CC0 assets.
Run from repository root: python3 scripts/art/build_companions.py
Registration does not certify final art quality or device performance.
"""
import hashlib, json, subprocess
from pathlib import Path
from luna_face import FACE_REVISION,face_targets,sculpt_face,split_head_material
from companion_recipes import RECIPES,style_hair,merged_face_targets
from makehuman_glb import read_obj, deform, fit_asset, mesh_arrays, target_values, read_mhclo, fit_morph, GLB
ROOT=Path(__file__).resolve().parents[2]
MPFB=ROOT/'tools/mpfb/data'
SYSTEM=ROOT/'art-sources/makehuman/system'
DRESS=ROOT/'art-sources/makehuman/dress01/clothes/toigo_camisole_dress_with_full_skirt/toigo_camisole_dress_with_full_skirt.mhclo'
OUT=ROOT/'art-sources/companions/luna'

NOTICE='''KTV adult companion: derived from MakeHuman hm08 and MPFB core assets (CC0 1.0), MakeHuman system assets (CC0) and selected dress01 garments and ballet flats by Margaret Toigo / MRT (CC0). Original core attribution: Data Collection AB, Joel Palmius, Jonas Hauquier (2020). Source asset license: https://creativecommons.org/publicdomain/zero/1.0/ . Source: https://www.makehumancommunity.org/about/license.html . Face albedo retouched using OpenAI image generation; source texture remains CC0. Face/hair shaping, nape bun geometry, skeleton compatibility names and original procedural motion are project-authored. Not a scanned person. Art refinement and device acceptance remain pending.'''

MORPHS=[('AA_VI_10_aa','mouth-open'),('AK_09_EyeBlinkLeft','eye-left-closure'),('AK_10_EyeBlinkRight','eye-right-closure'),('AK_44_MouthSmileLeft','mouth-corner-puller'),('AK_45_MouthSmileRight','mouth-upward-retraction')]


def resized_texture(path,name):
    size=512 if name in ['skin','eyes','eyebrows'] else 256 if name=='eyelashes' else 1024
    output=OUT/f'{name}-{size}.png'
    subprocess.run(['sips','-Z',str(size),'-s','format','png',str(path),'--out',str(output)],check=True,stdout=subprocess.DEVNULL)
    return output


def material_texture(mhclo_path,header):
    mat=mhclo_path.parent/header['material'][0]
    for line in mat.read_text().splitlines():
        if line.startswith('diffuseTexture '):return mat.parent/line.split(maxsplit=1)[1]
    return None


def build(character="luna"):
    config=RECIPES[character];out_dir=ROOT/"art-sources/companions"/character
    global OUT
    OUT=out_dir
    OUT.mkdir(parents=True,exist_ok=True)
    obj=read_obj(MPFB/'3dobjs/base.obj')
    recipe=[('macrodetails/asian-female-young',.9),('macrodetails/caucasian-female-young',.1),('macrodetails/universal-female-young-averagemuscle-averageweight',.8),('macrodetails/universal-female-young-averagemuscle-minweight',.2)]
    base=deform(obj['vertices'],[(MPFB/'targets'/f'{name}.target.gz',weight) for name,weight in recipe])
    face_recipe=merged_face_targets(character)
    base=sculpt_face(base,MPFB/'targets',reference=obj['vertices'],targets=face_recipe);recipe+=face_recipe;obj['vertices']=base
    floor=min(base[i][1] for i in obj['groups']['body']);height=max(base[i][1] for i in obj['groups']['body'])-floor;scale=1.70/height
    rig=json.loads((MPFB/'rigs/standard/rig.mixamo.json').read_text())['bones'];bone_names=list(rig)
    weights=[{} for _ in base]
    for name,values in json.loads((MPFB/'rigs/standard/weights.mixamo.json').read_text())['weights'].items():
        joint=bone_names.index(name)
        for index,weight in values:
            if weight>0:weights[int(index)][joint]=weight
    positions={}
    for name,bone in rig.items():
        head=bone['head'];indices=head.get('vertex_indices') if head['strategy']=='MEAN' else obj['groups'][head['cube_name']]
        positions[name]=[sum(base[i][a] for i in indices)/len(indices) for a in range(3)]
    parts=[];hidden=set()
    assets=[('dress',ROOT/'art-sources/makehuman/dress01/clothes'/config['dress']/(config['dress']+'.mhclo'),None),('hair',SYSTEM/'hair'/config['hair']/(config['hair']+'.mhclo'),None),('eyes',SYSTEM/'eyes/low-poly/low-poly.mhclo',None),('eyebrows',SYSTEM/'eyebrows/eyebrow004/eyebrow004.mhclo',None),('eyelashes',SYSTEM/'eyelashes/eyelashes01/eyelashes01.mhclo',None)]
    shoe=ROOT/'art-sources/makehuman/shoes01/clothes/toigo_ballet_flats/toigo_ballet_flats.mhclo'
    if shoe.exists():assets.append(('shoes',shoe,None))
    else:raise FileNotFoundError('CC0 ballet-flats asset is required before building the clothed draft')
    for name,path,_ in assets:
        fitted,part_weights,deleted,header=fit_asset(path,base,weights)
        if name=='hair':style_hair(fitted,part_weights,config,scale,floor,bone_names.index('mixamorig:Head'))
        hidden.update(deleted);parts.append((name,path,fitted,part_weights,header))
    target_morphs=[target_values(MPFB/'targets/expression/units/asian'/f'{target}.target.gz') for _,target in MORPHS]
    glb=GLB(NOTICE);glb.json['nodes']=[{'name':'luna-root','children':[]}]
    bone_ids={name:i+1 for i,name in enumerate(bone_names)}
    aliases={'Head':'Bip01 Head','Spine2':'Bip01 Spine2','LeftUpLeg':'Bip01 L Thigh','RightUpLeg':'Bip01 R Thigh','LeftLeg':'Bip01 L Calf','RightLeg':'Bip01 R Calf','LeftArm':'Bip01 L UpperArm','RightArm':'Bip01 R UpperArm','LeftForeArm':'Bip01 L Forearm','RightForeArm':'Bip01 R Forearm'}
    for name,bone in rig.items():
        p=positions[name];parent=bone['parent'];parent_position=positions[parent] if parent else [0.,floor,0.]
        glb.json['nodes'].append({'name':aliases.get(name.split(':')[-1],name.replace(':','_')),'translation':[(p[a]-parent_position[a])*scale for a in range(3)],'children':[]})
    inverse=[]
    for name,bone in rig.items():
        parent=bone_ids[bone['parent']] if bone['parent'] else 0;glb.json['nodes'][parent]['children'].append(bone_ids[name]);p=positions[name]
        inverse.extend([1,0,0,0,0,1,0,0,0,0,1,0,-p[0]*scale,-(p[1]-floor)*scale,-p[2]*scale,1])
    glb.json['skins']=[{'name':'MakeHuman mixamo weights, KTV compatibility bone names','joints':list(bone_ids.values()),'inverseBindMatrices':glb.accessor(inverse,'MAT4')}]
    skin=resized_texture(SYSTEM/'skins/young_asian_female/young_lightskinned_female_diffuse3.png','skin')
    skin_mat=glb.material('luna-natural-skin',texture=skin,roughness=.62)
    body=mesh_arrays(obj,weights,scale,floor,groups={'body'},deleted=hidden,morphs=target_morphs)
    torso,head=split_head_material(body)
    face_texture=resized_texture(ROOT/'art-sources/companions/luna/face-uv-retouched-v2.png','face')
    face_mat=glb.material('luna-refined-face',texture=face_texture,roughness=.58)
    for name,arrays,mat in [('body',torso,skin_mat),('face',head,face_mat)]:
        mesh=glb.mesh(f'luna-{name}',arrays,mat,[name for name,_ in MORPHS]);glb.json['nodes'].append({'name':f'luna-{name}','mesh':mesh,'skin':0});glb.json['nodes'][0]['children'].append(len(glb.json['nodes'])-1)
    part_stats=[]
    for name,path,fitted,part_weights,header in parts:
        texture=material_texture(path,header);color=(1,1,1,1);rough=.6;alpha=name in ['hair','eyebrows','eyelashes']
        if name=='dress':texture=None;color=(*config['dressColor'],1);rough=.36
        elif name=='hair':color=(*config['hairColor'],1);rough=.48
        elif name=='eyes':rough=.22
        elif name=='shoes':texture=None;color=(.50,.36,.22,1);rough=.42
        if texture:texture=resized_texture(texture,name)
        mat=glb.material(f'luna-{name}',color,texture,rough,alpha)
        if name in ['eyebrows','eyelashes']:
            glb.json['materials'][mat]['alphaMode']='BLEND';glb.json['materials'][mat].pop('alphaCutoff',None)
        morphs=None
        if name in ['eyebrows','eyelashes']:
            _,mapping,_=read_mhclo(path);scales=[1.,1.,1.]
            for axis,key in enumerate(['x_scale','y_scale','z_scale']):
                if key in header:
                    a,b,d=map(float,header[key]);scales[axis]=abs(base[int(a)][axis]-base[int(b)][axis])/d
            morphs=[fit_morph(mapping,base,target,scales) for target in target_morphs]
        arrays=mesh_arrays(fitted,part_weights,scale,floor,morphs=morphs);mesh=glb.mesh(f'luna-{name}',arrays,mat,[m[0] for m in MORPHS] if morphs else None)
        glb.json['nodes'].append({'name':f'luna-{name}','mesh':mesh,'skin':0});glb.json['nodes'][0]['children'].append(len(glb.json['nodes'])-1)
        part_stats.append({'name':name,'source':str(path.relative_to(ROOT)),'vertices':len(arrays['POSITION'])//3,'triangles':len(arrays['indices'])//3})
    for mesh in glb.json['meshes']:mesh['name']=mesh['name'].replace('luna-',character+'-',1)
    for node in glb.json['nodes']:node['name']=node['name'].replace('luna-',character+'-',1)
    for mat in glb.json['materials']:mat['name']=mat['name'].replace('luna-',character+'-',1)
    glb.json.update(scenes=[{'nodes':[0]}],scene=0)
    glb.json['asset']['extras']={'appearanceRecipe':config,'status':'integrated','faceRevision':FACE_REVISION,'character':character,'sourceRig':'MakeHuman mixamo','compatibilityRig':'KTV RocketboxRig bone naming','recipe':recipe}
    output=ROOT/'assets/characters'/f'{character}.glb';glb.save(output)
    record={'character':character,'status':'integrated','faceRevision':FACE_REVISION,'license':'CC0-1.0','notice':NOTICE,'source':'MakeHuman hm08/MPFB 2.0.18 + system assets + CC0 dress01/shoes01','recipe':recipe,'height':1.70,'morphs':[name for name,_ in MORPHS],'bones':len(bone_names),'bodyTriangles':len(body['indices'])//3,'parts':part_stats,'file':str(output.relative_to(ROOT)),'bytes':output.stat().st_size,'sha256':hashlib.sha256(output.read_bytes()).hexdigest(),'limitations':['Original procedural motion, not mocap','Draft dress skinning needs sitting inspection','No mobile performance acceptance','No claim of matching the concept portrait exactly']}
    record['appearanceRecipe']=config
    record['faceTexture']={'sourceLicense':'CC0-1.0','editTool':'OpenAI built-in image_gen','provenance':'art-sources/companions/luna/face-texture-v2.provenance.json','sha256':hashlib.sha256((ROOT/'art-sources/companions/luna/face-uv-retouched-v2.png').read_bytes()).hexdigest()}
    (OUT/'provenance.json').write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n');print(json.dumps(record,ensure_ascii=False,indent=2))

if __name__=='__main__':
    for character in RECIPES:build(character)
