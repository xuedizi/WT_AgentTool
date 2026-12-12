"""Offline MakeHuman hm08 -> skinned GLB helpers. No Blender/GPU dependency.
Reads original CC0 OBJ, target, MHCLO and weight data; never executes asset files.
"""
import gzip, json, math, struct, re
from pathlib import Path

def read_obj(path):
    result={'vertices':[],'uvs':[],'faces':[],'groups':{}}
    group='default'
    for line in Path(path).read_text().splitlines():
        fields=line.split()
        if not fields or fields[0].startswith('#'):continue
        if fields[0]=='v':result['vertices'].append([float(v) for v in fields[1:4]])
        elif fields[0]=='vt':result['uvs'].append([float(v) for v in fields[1:3]])
        elif fields[0]=='g':group=fields[1]
        elif fields[0]=='f':
            corners=[]
            for item in fields[1:]:
                parts=item.split('/');v=int(parts[0]);uv=int(parts[1]) if len(parts)>1 and parts[1] else 0
                corners.append((v-1 if v>0 else len(result['vertices'])+v,uv-1 if uv>0 else -1))
            if len(corners)<3:raise ValueError('OBJ face has fewer than three vertices')
            result['faces'].append({'group':group,'corners':corners})
            result['groups'].setdefault(group,set()).update(v for v,_ in corners)
    return result

def fit_vertex(mapping,vertices,scales):
    if len(mapping)==1:return list(vertices[int(mapping[0])])
    if len(mapping)!=9:raise ValueError('Unsupported MHCLO vertex mapping')
    ids=[int(v) for v in mapping[:3]];weights=mapping[3:6];offset=mapping[6:9]
    return [sum(vertices[ids[i]][axis]*weights[i] for i in range(3))+offset[axis]*scales[axis] for axis in range(3)]

def fit_morph(mapping,vertices,target,scales):
    posed=[list(v) for v in vertices]
    for index,delta in target.items():
        for axis in range(3):posed[index][axis]+=delta[axis]
    result={}
    for index,row in enumerate(mapping):
        rest=fit_vertex(row,vertices,scales);moved=fit_vertex(row,posed,scales)
        delta=[moved[a]-rest[a] for a in range(3)]
        if any(abs(v)>1e-9 for v in delta):result[index]=delta
    return result


def top_weights(weights):
    values=sorted(((int(j),float(w)) for j,w in weights.items() if w>0),key=lambda x:(-x[1],x[0]))[:4]
    total=sum(w for _,w in values)
    if not total>0:raise ValueError('Vertex has no positive skin weights')
    joints=[j for j,_ in values];result=[w/total for _,w in values]
    return joints+[0]*(4-len(joints)),result+[0.]*(4-len(result))

def target_values(path):
    result={}
    opener=gzip.open if str(path).endswith('.gz') else open
    with opener(path,'rt') as source:
        for line in source:
            fields=line.split()
            if not fields or fields[0].startswith('#'):continue
            result[int(fields[0])]=[float(v) for v in fields[1:4]]
    return result

def deform(vertices,targets):
    result=[list(v) for v in vertices]
    for path,weight in targets:
        for index,offset in target_values(path).items():
            for axis in range(3):result[index][axis]+=offset[axis]*weight
    return result

def read_mhclo(path):
    header={};mapping=[];deleted=set();section='header'
    for line in Path(path).read_text().splitlines():
        fields=line.split()
        if not fields or fields[0].startswith('#'):continue
        if fields[0]=='verts':section='verts';continue
        if fields[0]=='delete_verts':section='delete';continue
        if fields[0] in ['weights','vertexboneweights']:section='other';continue
        if fields[0][0].isalpha():header[fields[0]]=fields[1:]
        elif section=='header':raise ValueError('Numeric data before MHCLO verts section')
        elif section=='verts':mapping.append([float(v) for v in fields])
        elif section=='delete':
            for match in re.finditer(r'(\d+)(?:\s*-\s*(\d+))?',line):
                start=int(match[1]);end=int(match[2]) if match[2] else start;deleted.update(range(start,end+1))
    return header,mapping,deleted

def fit_asset(path,base,weights):
    header,mapping,deleted=read_mhclo(path);obj=read_obj(Path(path).parent/header['obj_file'][0])
    if len(mapping)!=len(obj['vertices']):raise ValueError('MHCLO mapping count does not match OBJ')
    scales=[1.,1.,1.]
    for axis,key in enumerate(['x_scale','y_scale','z_scale']):
        if key in header:
            a,b,distance=map(float,header[key]);scales[axis]=abs(base[int(a)][axis]-base[int(b)][axis])/distance
    fitted=[fit_vertex(row,base,scales) for row in mapping];fitted_weights=[]
    for row in mapping:
        mixed={}
        refs=[(int(row[0]),1.)] if len(row)==1 else [(int(row[i]),row[3+i]) for i in range(3)]
        for index,factor in refs:
            for joint,weight in weights[index].items():mixed[joint]=mixed.get(joint,0)+weight*factor
        fitted_weights.append(mixed)
    obj['vertices']=fitted;return obj,fitted_weights,deleted,header

def normalize(v):
    length=math.sqrt(sum(x*x for x in v))
    return [x/length for x in v] if length>1e-10 else [0.,1.,0.]

def mesh_arrays(obj,weights,scale,floor,*,groups=None,deleted=None,morphs=None):
    faces=[f for f in obj['faces'] if (groups is None or f['group'] in groups) and not all(v in (deleted or set()) for v,_ in f['corners'])]
    normals=[[0.,0.,0.] for _ in obj['vertices']];triangles=[]
    for face in faces:
        for i in range(1,len(face['corners'])-1):
            tri=[face['corners'][0],face['corners'][i],face['corners'][i+1]];triangles.append(tri)
            a,b,c=[obj['vertices'][v] for v,_ in tri];u=[b[i]-a[i] for i in range(3)];v=[c[i]-a[i] for i in range(3)]
            n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
            for index,_ in tri:
                for axis in range(3):normals[index][axis]+=n[axis]
    out={'POSITION':[],'NORMAL':[],'TEXCOORD_0':[],'JOINTS_0':[],'WEIGHTS_0':[],'indices':[],'morphs':[[] for _ in (morphs or [])]};cache={}
    for tri in triangles:
        for corner in tri:
            if corner not in cache:
                index,uv=corner;cache[corner]=len(cache);p=obj['vertices'][index]
                out['POSITION'].extend([p[0]*scale,(p[1]-floor)*scale,p[2]*scale]);out['NORMAL'].extend(normalize(normals[index]))
                out['TEXCOORD_0'].extend([obj['uvs'][uv][0],1-obj['uvs'][uv][1]] if uv>=0 else [0.,0.])
                joints,values=top_weights(weights[index]);out['JOINTS_0'].extend(joints);out['WEIGHTS_0'].extend(values)
                for dest,target in zip(out['morphs'],morphs or []):dest.extend([x*scale for x in target.get(index,[0.,0.,0.])])
            out['indices'].append(cache[corner])
    return out

class GLB:
    def __init__(self,copyright):
        self.binary=bytearray();self.json={'asset':{'version':'2.0','generator':'KTV offline MakeHuman pipeline','copyright':copyright},'buffers':[{}],'bufferViews':[],'accessors':[],'meshes':[],'nodes':[],'skins':[],'materials':[],'images':[],'textures':[],'samplers':[{'magFilter':9729,'minFilter':9987,'wrapS':10497,'wrapT':10497}]}
    def blob(self,data):
        while len(self.binary)%4:self.binary.append(0)
        index=len(self.json['bufferViews']);self.json['bufferViews'].append({'buffer':0,'byteOffset':len(self.binary),'byteLength':len(data)});self.binary.extend(data);return index
    def accessor(self,values,kind,component=5126):
        count={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}[kind];fmt={5126:'f',5123:'H',5125:'I'}[component]
        view=self.blob(struct.pack('<'+fmt*len(values),*values));entry={'bufferView':view,'componentType':component,'count':len(values)//count,'type':kind}
        if kind=='VEC3':entry.update(min=[min(values[a::3]) for a in range(3)],max=[max(values[a::3]) for a in range(3)])
        self.json['accessors'].append(entry);return len(self.json['accessors'])-1
    def material(self,name,color=(1.,1.,1.,1.),texture=None,roughness=.65,alpha=False):
        pbr={'baseColorFactor':list(color),'metallicFactor':0,'roughnessFactor':roughness}
        if texture:
            ext=Path(texture).suffix.lower();mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp'}[ext]
            image=len(self.json['images']);self.json['images'].append({'bufferView':self.blob(Path(texture).read_bytes()),'mimeType':mime})
            tex=len(self.json['textures']);self.json['textures'].append({'source':image,'sampler':0});pbr['baseColorTexture']={'index':tex}
        material={'name':name,'pbrMetallicRoughness':pbr,'doubleSided':True}
        if alpha:material.update(alphaMode='MASK',alphaCutoff=.35)
        self.json['materials'].append(material);return len(self.json['materials'])-1
    def mesh(self,name,data,material,morph_names=None):
        attrs={key:self.accessor(data[key],kind,5123 if key=='JOINTS_0' else 5126) for key,kind in [('POSITION','VEC3'),('NORMAL','VEC3'),('TEXCOORD_0','VEC2'),('JOINTS_0','VEC4'),('WEIGHTS_0','VEC4')]}
        primitive={'attributes':attrs,'indices':self.accessor(data['indices'],'SCALAR',5123 if max(data['indices'])<65536 else 5125),'material':material,'mode':4}
        mesh={'name':name,'primitives':[primitive]}
        if morph_names:
            primitive['targets']=[{'POSITION':self.accessor(values,'VEC3')} for values in data['morphs']];mesh['weights']=[0.]*len(morph_names);mesh['extras']={'targetNames':morph_names}
        self.json['meshes'].append(mesh);return len(self.json['meshes'])-1
    def save(self,path):
        self.json['buffers'][0]['byteLength']=len(self.binary);text=json.dumps(self.json,separators=(',',':')).encode();text+=b' '*((-len(text))%4);self.binary+=b'\0'*((-len(self.binary))%4)
        output=struct.pack('<III',0x46546c67,2,28+len(text)+len(self.binary))+struct.pack('<II',len(text),0x4e4f534a)+text+struct.pack('<II',len(self.binary),0x004e4942)+self.binary
        Path(path).write_bytes(output)
