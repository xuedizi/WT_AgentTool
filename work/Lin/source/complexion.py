import numpy as np
import cv2
from fit import smooth,f
from pathlib import Path
# Barycentric refinement of the head preserves joint influence and expression offsets.
def refine(head,nb):
    p=np.array(head['POSITION']).reshape(-1,3)
    n=np.array(head['NORMAL']).reshape(-1,3)
    uv=np.array(head['TEXCOORD_0']).reshape(-1,2)
    bones=np.array(head['JOINTS_0']).reshape(-1,4)
    w=np.zeros((len(p),nb))
    np.add.at(w,(np.arange(len(p))[:,None],bones),np.array(head['WEIGHTS_0']).reshape(-1,4))
    morphs=[np.array(t).reshape(-1,3) for t in head['morphs']]
    faces=np.array(head['indices']).reshape(-1,3)
    for step in range(2):
        ed=np.sort(faces[:,[[0,1],[1,2],[2,0]]],axis=2).reshape(-1,2)
        pairs,rev=np.unique(ed,axis=0,return_inverse=True)
        a,b,c=faces.T;u,v,t=rev.reshape(-1,3).T+len(p)
        faces=np.vstack([np.stack(tri,1) for tri in [(a,u,t),(u,b,v),(t,v,c),(u,v,t)]])
        def interp(attr):return np.vstack([attr,attr[pairs].mean(1)])
        p,n,uv,w=map(interp,[p,n,uv,w])
        morphs=list(map(interp,morphs))
    n/=np.linalg.norm(n,axis=1,keepdims=True).clip(.00001)
    joints=np.argsort(-w,axis=1)[:,:4];sw=np.take_along_axis(w,joints,1);sw/=sw.sum(1,keepdims=True)
    joints[sw==0]=0
    head.update(POSITION=p.ravel().tolist(),NORMAL=n.ravel().tolist(),TEXCOORD_0=uv.ravel().tolist(),indices=faces.ravel().tolist(),JOINTS_0=joints.ravel().tolist(),WEIGHTS_0=sw.ravel().tolist(),morphs=[m.ravel().tolist() for m in morphs])
    return p,n
tone=np.array([.75,.535,.455])
def pigment(head,nb):
    p,n=refine(head,nb)
    x,y,z=p.T;y=y-.009*smooth((y-1.407)/.087)
    lm=f['front'];o=(lm[468]+lm[473])*.5
    d=lm[263]-lm[33];sc=np.linalg.norm(d)/.094;a=np.arctan2(d[1],d[0])
    u=x*sc;v=(1.583-y)*sc
    px=u*np.cos(a)-v*np.sin(a)+o[0]
    py=v*np.cos(a)+u*np.sin(a)+o[1]
    # Sample the video frame in the fitted camera for each 3D vertex.
    rgb=cv2.imread(str(Path(__file__).with_name('ref.png')))[:,:,::-1]/255.
    py-=2.75*smooth((-v-9)/11)
    i,j=np.clip(px.astype(int),0,144),np.clip(py.astype(int),0,188)
    col=np.zeros((len(p),3))
    for b in (0,1):
        for c in (0,1):
            col+=rgb[j+b,i+c]*np.clip((1-abs(px-i-c))*(1-abs(py-j-b)),0,1)[:,None]
    limit=np.interp(v,[-70,-52,-36,-24,1,22,41,60,76,88],[6,23,37,49,51,53,48,41,27,9])
    mask=smooth((limit-abs(u))/10)*smooth((z-.089)/.03)*smooth((v+65)/17)*smooth((88-v)/15)
    mask*=1-.77*smooth((u-35)/11)*smooth((-v+6)/21)
    # Use the modeled eyeballs under the upper and lower lids.
    eyelid=np.exp(-((abs(u)-27.8)/12.2)**6-((v-.25)/4.65)**4)
    albedo=np.clip((np.clip(col,0,1)**2.15)*[1.11,1.04,.975],0,1)
    albedo=albedo+(tone-albedo)*(.24*eyelid[:,None])
    albedo+=(tone-albedo)*(.51*np.exp(-((abs(u)-28)/20)**4-((v-9)/7)**2))[:,None]
    albedo+=(tone-albedo)*(.25*np.exp(-((abs(u)-10)/18)**4-((v-30)/14)**2))[:,None]
    mask2=np.exp(-((abs(u)-28)/15.)**6-((v-1)/5.3)**4)
    albedo*=1-.20*mask2[:,None]
    shade=(.95+.05*np.clip(n[:,2],0,1))[:,None]
    color=tone*(1-mask[:,None])+albedo*mask[:,None]
    color*=shade
    return np.clip(color,0,1)
