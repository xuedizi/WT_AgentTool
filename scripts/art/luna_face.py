"""Luna v3: slightly slimmer cheeks and jaw, retaining natural adult proportions."""
FACE_REVISION=3

# Exact pixel crop from the 2048 square MakeHuman skin atlas.
HEAD_UV_RECT=(1229/2048,307/2048,819/2048,1434/2048)

def split_head_material(data):
    """Partition already-smoothed triangles; keep shared seam normals/skin/morphs identical."""
    x,y,w,h=HEAD_UV_RECT
    partitions=[[],[]]
    for offset in range(0,len(data['indices']),3):
        tri=data['indices'][offset:offset+3]
        head=all(x<=data['TEXCOORD_0'][i*2]<=x+w and y<=data['TEXCOORD_0'][i*2+1]<=y+h and data['POSITION'][i*3+1]>1.35 for i in tri)
        partitions[int(head)].extend(tri)
    result=[]
    sizes={'POSITION':3,'NORMAL':3,'TEXCOORD_0':2,'JOINTS_0':4,'WEIGHTS_0':4}
    for head,indices in enumerate(partitions):
        out={key:[] for key in sizes};out.update(indices=[],morphs=[[] for _ in data['morphs']]);cache={}
        for i in indices:
            if i not in cache:
                cache[i]=len(cache)
                for key,size in sizes.items():out[key].extend(data[key][i*size:(i+1)*size])
                if head:out['TEXCOORD_0'][-2:]=[(out['TEXCOORD_0'][-2]-x)/w,(out['TEXCOORD_0'][-1]-y)/h]
                for dest,source in zip(out['morphs'],data['morphs']):dest.extend(source[i*3:(i+1)*3])
            out['indices'].append(cache[i])
        result.append(out)
    return result

def face_targets():
    targets=[
        ('head/head-oval',.42),('head/head-scale-horiz-decr',.18),('head/head-scale-vert-decr',.18),
        ('chin/chin-bones-decr',.65),('chin/chin-width-decr',.22),
        ('chin/chin-prominent-decr',.08),('chin/chin-height-decr',.14),
        ('eyebrows/eyebrows-angle-up',.35),('eyebrows/eyebrows-trans-up',.06),
        ('nose/nose-width1-decr',.14),('nose/nose-width2-decr',.18),
        ('nose/nose-width3-decr',.25),('nose/nose-nostrils-width-decr',.18),
        ('nose/nose-point-width-decr',.14),('nose/nose-volume-decr',.08),
        ('nose/nose-point-up',.04),('nose/nose-scale-vert-decr',.20),
        ('mouth/mouth-scale-horiz-decr',.06),('mouth/mouth-upperlip-volume-incr',.08),
        ('mouth/mouth-lowerlip-volume-incr',.04),('mouth/mouth-angles-up',.04),
        ('mouth/mouth-trans-up',.18)
    ]
    for side in ['l','r']:
        targets.extend([(f'cheek/{side}-cheek-bones-decr',.24),(f'cheek/{side}-cheek-inner-incr',.10),
                        (f'eyes/{side}-eye-height2-incr',.12),(f'eyes/{side}-eye-scale-incr',.06),
                        (f'eyes/{side}-eye-bag-decr',.20)])
    return targets

def sculpt_face(vertices,target_dir,reference=None,targets=None):
    from makehuman_glb import deform
    reference=reference if reference is not None else vertices
    deformed=deform(vertices,[(target_dir/f'{name}.target.gz',weight) for name,weight in (targets if targets is not None else face_targets())])
    result=[]
    for point,changed,rest in zip(vertices,deformed,reference):
        # hm08 reference coordinates: fade at the neck, with zero influence on shoulders/body.
        t=max(0.,min(1.,(rest[1]-5.3)/.8));blend=t*t*(3-2*t)
        result.append([point[a]+(changed[a]-point[a])*blend for a in range(3)])
    return result
