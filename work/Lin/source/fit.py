import numpy as np
from pathlib import Path
from scipy.interpolate import RBFInterpolator
def calibrate():
    scan=np.load('/tmp/linmarks.npz')
    q=scan['pts']; m=scan['m']
    ids=np.where((np.abs(m[:,0])<.12)&(m[:,2]<.04)&(m[:,4]>.1))[0]
    poses=[]
    for i in ids:
        landmarks=q[i].copy()
        axis=landmarks[263]-landmarks[33]
        a=np.arctan2(axis[1],axis[0]);cs=np.cos(a);sn=np.sin(a)
        xy=(landmarks[:,:2]-(landmarks[468,:2]+landmarks[473,:2])*.5)@np.array([[cs,-sn],[sn,cs]])
        poses.append(xy/np.linalg.norm(axis[:2])*94)
    print('fit frames',scan['ids'][ids])
    np.savez('fitting.npz',positions=np.median(poses,axis=0),front=q[scan['ids']==60][0,:,:2]-[186,218])
if __name__=='__main__':calibrate()
def smooth(t):
    t=np.clip(t,0,1);return t*t*(3-2*t)
f=np.load('fitting.npz') if Path('fitting.npz').exists() else None
def shape(points):
    q=f['positions'];dst=[];src=[]
    for x,y,l,r in [(43,1585,33,263),(16,1582,133,362),(30,1583,468,473),(31,1590,159,386),(31,1577,145,374),(15,1543,98,327),(25,1520,61,291),(0,1552,1,1),(0,1540,2,2),(0,1521,13,13),(0,1511,17,17),(0,1531,0,0),(0,1476,152,152),(0,1647,10,10),(74,1582,127,356),(72,1562,234,454),(67,1543,132,361),(57,1520,58,288),(45,1502,136,365),(26,1486,149,378)]:
        for sign in ((-1,1) if x else (1,)):
            src.append([sign*x,y])
            target=[sign*(q[r,0]-q[l,0])/2,1583-(q[r,1]+q[l,1])/2]
            if l==159:target[1]+=1.65
            if l==145:target[1]-=1.28
            dst.append(target)
    src=np.array(src);dst=np.array(dst)
    fit=RBFInterpolator(src,dst-src,smoothing=12)
    out=points.copy()
    x,y,z=points.T
    mask=(y>1.435)&(z>.042)
    strength=smooth((z[mask]-.044)/.065)*smooth((y[mask]-1.435)/.043)*smooth((1.706-y[mask])/.063)
    out[mask,:2]+=fit(points[mask,:2]*1000)*strength[:,None]*.001
    out[:,2]+=.002*np.exp(-((y-1.554)/.018)**2-(x/.013)**2)*smooth((z-.125)/.018)
    # Slim the torso and upper arms, keep leg and foot joint frames consistent.
    out[:,0]*=1-.064*smooth((1.465-y)/.10)*smooth((y-.51)/.26)-.077*np.exp(-((y-1.09)/.12)**2)*smooth((.23-np.abs(x))/.06)
    out[:,0]*=1-.069*np.exp(-((y-.835)/.195)**2)*smooth((.274-abs(x))/.055)
    out[:,1]+= .009*smooth((y-1.407)/.078)
    # Taper jaw and soften the projection of the nose bridge.
    out[:,0]*=1-.16*np.exp(-((y-1.483)/.029)**2)*smooth((z-.024)/.073)
    out[:,2]-=.004*np.exp(-((y-1.55)/.032)**2-(x/.014)**2)*smooth((z-.137)/.019)
    out[:,1]+= .0028*(1-np.exp(-(x/.028)**2))*np.exp(-((y-1.485)/.022)**2)*smooth((z-.054)/.058)
    out[:,0]*=1-.047*np.exp(-((y-1.55)/.048)**2)*smooth((z-.07)/.05)
    return out
