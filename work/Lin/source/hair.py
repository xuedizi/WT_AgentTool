import numpy as np
from scipy.interpolate import CubicSpline
from wardrobe import Surface,unit
def coiffe(g,part,material,bones):
    w={bones.index('Head'):1.}
    lock=Surface()
    def curl(keys,curl=0,n=34,m=28):
        t=np.linspace(0,len(keys)-1,n)
        data=CubicSpline(np.arange(len(keys)),keys,axis=0)(t)*.001
        path=data[:,:3];r=np.maximum(.00018,data[:,3]);depth=np.maximum(.00012,data[:,4])
        direction=unit(np.gradient(path,axis=0))
        a=unit(np.cross(direction,[0,0,1]));b=np.cross(a,direction)
        theta=np.arange(m)*2*np.pi/m
        theta=theta[None,:]+curl*t[:,None]
        amp=1+.025*np.cos(11*theta+.2*t[:,None])
        grid=path[:,None]+(np.cos(theta)*amp*r[:,None])[:,:,None]*a[:,None]+(np.sin(theta)*amp*depth[:,None])[:,:,None]*b[:,None]
        lock.add(grid,w)
    # Offset part, sweeping over the right temple and falling just below the cheek.
    curl([[-22,1683,109,4,5],[-6,1701,121,17,18],[33,1691,124,23,18],[63,1655,114,20,16],[75,1609,108,15,12],[78,1561,113,11,8],[69,1515,125,6,4],[57,1465,104,.3,.4]],.1)
    curl([[-18,1676,121,4,3],[3,1687,134,12,9],[34,1668,139,12,9],[51,1642,138,9,7],[57,1601,136,7,4],[61,1567,139,5,3],[58,1502,127,.2,.2]])
    curl([[-12,1701,86,8,9],[31,1694,89,19,23],[67,1657,80,23,21],[79,1612,76,16,21],[74,1560,86,13,11],[70,1507,103,5,4],[74,1466,123,.2,.2]])
    curl([[-15,1682,110,6,4],[-43,1673,113,15,12],[-68,1642,94,16,14],[-79,1604,75,10,10],[-70,1568,65,3,4]])
    curl([[-30,1666,124,2,3],[-60,1637,119,5,3],[-69,1604,103,6,4],[-73,1565,97,4,3],[-68,1521,94,2,2],[-61,1474,102,.2,.2]])
    for i in range(4):
        curl([[52+i*3,1654,132,1.2,1],[60+i*3,1606,137-i*4,1.6,1],[65+i*3,1555,141-i*6,1,1],[57+i*5,1495-i*9,130-i*8,.1,.1]],n=25,m=8)
    for i in range(3):
        curl([[-69,1612,84,1,1],[-76-i,1568,80+3*i,1,.7],[-71-i,1521,76+4*i,.8,.65],[-63-i,1476-i*8,90+3*i,.16,.1]],n=25,m=8)
    curl([[-48,1554,-21,9,9],[-38,1530,-31,26,27],[2,1535,-50,38,30],[41,1531,-33,27,25],[48,1555,-24,7,6]])
    curl([[-12,1695,93,9,12],[30,1694,70,20,23],[68,1653,52,20,26],[77,1610,43,15,22],[65,1570,31,9,10]])
    curl([[0,1648,-32,26,16],[0,1610,-41,35,23],[0,1564,-44,37,24],[0,1517,-47,28,17]])
    hair=lock.data()
    prim=part('Side sweep',hair,material('Espresso',(.074,.052,.036),.57))
    u,v=np.array(hair['TEXCOORD_0']).reshape(-1,2).T
    pattern=.71+.12*np.cos(18*np.pi*u)+.12*np.sin(30*np.pi*u-1.2*v)+.045*np.cos(6*np.pi*u)
    prim['attributes']['COLOR_0']=g.accessor(np.repeat(pattern,3).tolist(),'VEC3')
    inside=Surface()
    inside.jewel([0,1.522,.132],[.021,.008,.0035],w)
    part('Mouth cavity',inside.data(),material('Lip shadow',(.073,.009,.015),.87))
