import numpy as np, json, struct
f=open('../Serena.glb','rb');f.seek(12);n=struct.unpack('<I',f.read(4))[0];f.read(4);g=json.loads(f.read(n));f.read(8);buf=f.read()
def get(i):
 a=g['accessors'][i];b=g['bufferViews'][a['bufferView']];return np.frombuffer(buf,'<f4',b['byteLength']//4,b['byteOffset']).reshape(a['count'],-1)
for a in g['animations']:
 print(a['name'])
 for c in a['channels']:
    if c['target']['path']=='rotation':
        q=get(a['samplers'][c['sampler']]['output']);ang=np.arccos(np.clip((q[:-1]*q[1:]).sum(1),-1,1))*360/np.pi
        if ang.max()>20:print(g['nodes'][c['target']['node']]['name'],ang.max(),ang.argmax())
m=next(m for m in g['meshes'] if m['name']=='Portrait')
p=get(m['primitives'][0]['attributes']['POSITION'])
for y in np.arange(1.486,1.591,.003):
 s=p[(abs(p[:,1]-y)<.0015)&(abs(p[:,0])<.03)]
 if len(s):print(round(y,3),s[:,2].max().round(4),s[s[:,2].argmax(),0].round(4))
