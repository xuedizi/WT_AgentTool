from math import pi,sin,cos,sqrt,atan2,acos
import numpy as np
V=np.array
I=np.eye(3)
def norm(v):return np.linalg.norm(v)
def unit(v):return v/max(1e-9,norm(v))
def frame(v,h):
    a=unit(v);b=unit(np.cross(a,h));return np.column_stack([a,b,np.cross(a,b)])
def align(v,h,d,q):return frame(d,q)@frame(v,h).T
def xyz(x=0,y=0,z=0):
    a,b,c=cos(x),cos(y),cos(z);p,q,r=sin(x),sin(y),sin(z)
    return V([[b,0,q],[0,1,0],[-q,0,b]])@V([[c,-r,0],[r,c,0],[0,0,1]])@V([[1,0,0],[0,a,-p],[0,p,a]])
def quat(m):
    a=np.trace(m)
    if a>0:
        r=sqrt(1+a)*2
        return V([(m[2,1]-m[1,2])/r,(m[0,2]-m[2,0])/r,(m[1,0]-m[0,1])/r,.25*r])
    i=np.argmax(np.diag(m));j=(i+1)%3;k=(j+1)%3
    r=sqrt(1+m[i,i]-m[j,j]-m[k,k])*2
    q=np.zeros(4);q[i]=.25*r;q[j]=(m[i,j]+m[j,i])/r;q[k]=(m[i,k]+m[k,i])/r;q[3]=(m[k,j]-m[j,k])/r
    return q
def ramp(a,b,x):
    u=min(max((x-a)/(b-a),0.),1.);return u*u*(3.-2.*u)
def animate(g,bones,pos,parents,bp):
    J=g.json;J['animations']=[]
    delta={k:v-pos.get(parents[k],np.zeros(3)) for k,v in pos.items()}
    heel=-float(bp[:,1].min())
    def sample(name,t):
        a=2*pi*t;s=sin(a);c=cos(a)
        sway=name=='sway';walk=name=='walk';dance=name=='dance';wave=name=='wave';bow=name=='bow'
        w=ramp(.03,.26,t)*(1-ramp(.72,.96,t)) if wave else 0
        nod=sin(pi*t)**2 if bow else 0
        shift=.014*s;turn=.033*c;roll=.018*s;bounce=.003*c;pitch=.018+.007*s;look=.09*s;tilt=.033*c
        if name=='idle':shift+=.018;roll+=.021;turn-=.045;tilt-=.023
        if walk:
            shift=.029*s;turn=-.093*c;roll=.044*s;bounce=-.016*cos(2*a);pitch=.032;look=-.043*c;tilt=.022*s
        if sway:
            shift=.036*s;turn=.117*s;roll=.052*s;pitch=-.005+.024*sin(2*a);bounce=-.009*cos(2*a)
            look=-.106*s;tilt=-.05*s-.03
        if wave:shift-=.035*w;turn+=.18*w;tilt+=.11*w;look*=.35
        if bow:pitch+=.45*nod;shift*=.12;turn*=.15;tilt*=.25;look*=.15
        if dance:
            shift=.096*sin(2*a);turn=.30*sin(2*a+.68);roll=.105*sin(2*a-.6)
            bounce=-.028*cos(4*a)+.009*sin(8*a);pitch=.06+.062*sin(4*a);look=.37*sin(2*a-.7);tilt=.13*sin(2*a-.5)
        feet={}
        pelvis=xyz(0,turn,roll)
        height=pos['Hips'][1]+heel-.022+bounce
        for side,sign in [('Left',1),('Right',-1)]:
            u=(t+(0 if sign==1 else .5))%1.
            x=.094*sign;z=.032+.038*sign;lift=0.;toe=0.
            if walk:
                v=max(0,2*u-1)
                z=.032+.195*((1-4*u) if u<=.5 else (-1+2*ramp(0,1,v)))
                x=sign*(.068-.012*sin(pi*v))
                lift=.108*(sin(pi*v)**1.6)
                toe=.32*sin(pi*v)**2*(1.1-v)
            if dance:
                u=(2*t+(.5 if sign==1 else 0))%1
                step=ramp(.04,.29,u)*(1-ramp(.72,.97,u))
                x=sign*(.098+.096*step)
                lift=.06*(sin(pi*min(1,max(0,(u-.04)/.25)))**2+sin(pi*min(1,max(0,(u-.72)/.25)))**2)
                z=.047+.064*step*sign
                toe=lift*2.5
            ankle=V([x,pos[side+'Foot'][1]+heel+lift,z])
            feet[side]=(ankle,xyz(toe,.085*sign))
            hip=pelvis@delta[side+'UpLeg']+V([shift,0.,.023-.058*nod])
            reach=norm(delta[side+'Leg'])+norm(delta[side+'Foot'])-.001
            height=min(height,ankle[1]-hip[1]+sqrt(max(.01,reach**2-(hip[0]-x)**2-(hip[2]-z)**2)))
        root=V([shift,height,.023-.058*nod])
        R={None:I};P={None:np.zeros(3)}
        def put(k,r=None):
            parent=parents[k];R[k]=R[parent] if r is None else r
            P[k]=P[parent]+R[parent]@delta[k] if parent else root
        put('Hips',pelvis)
        chestTurn=turn*(-.75 if walk else -.44 if dance else .75)
        for i,k in enumerate(['Spine','Spine1','Spine2']):
            b=(i+1)/3
            put(k,xyz(pitch*b,turn*(1-b)+chestTurn*b,roll*(1-b*1.6)))
        put('Neck',xyz(pitch*.85,(chestTurn+look)*.5,tilt*.45))
        put('Head',xyz((-.038 if sway else .01)+.025*c+nod*.61+(.052*sin(4*a) if dance else 0),look,tilt))
        for side,sign in [('Left',1),('Right',-1)]:
            thigh,knee,foot=[side+x for x in ['UpLeg','Leg','Foot']]
            ankle,fR=feet[side];put(thigh)
            d=ankle-P[thigh];l=norm(delta[knee]);m=norm(delta[foot]);dist=norm(d)
            axis=unit(d);h=(dist**2+l*l-m*m)/(2*dist)
            pole=V([sign*.105+turn*.42,0,1])
            seg=axis*h+unit(pole-axis*(axis@pole))*sqrt(max(0,l*l-h*h))
            put(thigh,align(delta[knee],[0,0,1],seg,pole))
            put(knee,align(delta[foot],[0,0,1],d-seg,pole));put(foot,fR)
            shoulder,arm,fore,hand=[side+x for x in ['Shoulder','Arm','ForeArm','Hand']]
            hello=w if sign<0 else 0.
            put(shoulder,R['Spine2']@xyz(0,0,sign*(.11*hello+(.075+.06*sign*s if dance else 0))))
            # Elbow and wrist paths are offset in phase, in the chest frame.
            up=V([sign*.194,-1,-.19+.037*s*sign]);low=V([sign*.065,-1,.25+.06*c*sign])
            if walk:
                up[0]=sign*.465
                up[2]+=-sign*.325*c;low[2]+=-sign*.42*cos(a-.19)
            if bow:up[2]+=.37*nod;low[2]+=.33*nod;low[0]+=sign*.19*nod
            if dance:
                b=2*a+(.0 if sign==1 else pi)
                reach=.5+.5*sin(a*sign-.8)
                up=V([sign*(.70+.16*cos(b)), -.55+reach*.79+.26*sin(b),.14+.28*cos(b)])
                low=V([sign*(.56*cos(b-.6)-.12),-.38+1.38*reach+.48*sin(b-.6),.63+.19*cos(b)])
            if sway:
                up=V([-sign*.033+.109*s,-1,.249+.081*sign*s])
                low=V([-sign*.17+.27*s+.045*c,.736+.18*sign*s-.11*sign*c,.91])
            if hello:
                up=up*(1-hello)+V([sign*.77,-.61,.32])*hello
                low=low*(1-hello)+V([sign*(.22+.16*sin(4*a)),.95,.28])*hello+V([0,0,1.32])*sin(pi*hello)
            up=unit(up);low=unit(low)
            chest=R['Spine2']
            hint=V([-sign*.16,0,1.])
            put(arm,chest@align(delta[fore],delta[hand],up,hint))
            across=pos[hand+'Index1']-pos[hand+'Pinky1']
            mid=delta[hand+'Middle1']
            q=V([-sign*(.16+.35*max(0,low[2])),.25,1.0])
            if dance:q=V([-sign,.04,.16])
            q=q*(1-hello)+V([-sign,0,.08])*hello
            if sway:q=V([sign*.43,0.,-1.])
            put(fore,chest@align(delta[hand],across,low,q))
            fingers=unit(low+V([sign*.28*sin(4*a-.24)*hello,.04,.06]))
            if dance:fingers=unit(low+V([.17*sign*cos(4*a),-.20,.07]))
            if sway:fingers=unit(V([-.18*sign+.34*s,1,.25]))
            put(hand,chest@align(mid,across,fingers,q))
            relaxed=(1-hello)*(.61 if dance else .67)
            if sway:relaxed=1.
            for f in ('Index','Middle','Ring','Pinky'):
                k=hand+f+'1';d=delta[hand+f+'2']
                along=unit(mid);acrossPalm=unit(across-along*(along@across))
                inward=unit(np.cross(along,acrossPalm))*sign
                new=unit(d)*(.97-relaxed*.62)+relaxed*(.72*along+.32*inward)
                if sway:new=.50*along+.86*inward
                put(k,R[hand]@align(d,acrossPalm,new,acrossPalm))
                k=hand+f+'2'
                put(k,R[parents[k]]@align(along,acrossPalm,along+inward*.38*relaxed if not sway else along*.055+inward,acrossPalm))
                if sway:
                    k=hand+f+'3'
                    put(k,R[parents[k]]@align(along,acrossPalm,along*.44+inward,acrossPalm))
            if sway:
                k=hand+'Thumb1'
                put(k,R[hand]@align(delta[hand+'Thumb2'],mid,along+.33*inward+.62*acrossPalm,inward))
        tracks={(k,'rotation'):quat(R[parents[k]].T@r) for k,r in R.items() if k is not None}
        tracks[('Hips','translation')]=root
        blink=max(0,1-abs(t-.72)*30)**1.4
        smile=.018+.25*w+.11*nod+(.17 if dance else 0)
        for n in ('Portrait','Lashes'):
            tracks[(n,'weights')]=[0.,blink*.83,blink*.83,smile,smile*.56]
        return tracks
    for name,duration in [('idle',4.),('walk',1.16),('dance',4.),('wave',3.2),('bow',2.4),('sway',2.1)]:
        count=round(30*duration);times=np.linspace(0,duration,count+1)
        frames=[sample(name,i/count) for i in range(count)];frames.append(frames[0])
        time=g.accessor(times.tolist(),'SCALAR')
        J['accessors'][time].update(min=[0.],max=[duration])
        anim={'name':name,'samplers':[],'channels':[]};J['animations'].append(anim)
        for k,path in frames[0]:
            values=V([f[(k,path)] for f in frames])
            if path=='rotation':
                for i in range(1,len(values)):
                    if values[i]@values[i-1]<0:values[i]*=-1
            kind={'translation':'VEC3','rotation':'VEC4','weights':'SCALAR'}[path]
            out=g.accessor(values.ravel().tolist(),kind)
            j=next(i for i,n in enumerate(J['nodes']) if n['name']==k)
            anim['channels'].append({'sampler':len(anim['samplers']),'target':{'node':j,'path':path}})
            anim['samplers'].append({'input':time,'output':out,'interpolation':'LINEAR'})
