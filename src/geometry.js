const rgb=hex=>{if(!/^#[\da-f]{6}$/i.test(hex))hex='#a698bc';return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);};
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
const unit=a=>{const l=Math.hypot(...a)||1;return a.map(v=>v/l);};
const multiply=(a,b)=>{const c=new Float32Array(16);for(let col=0;col<4;col++)for(let row=0;row<4;row++)for(let i=0;i<4;i++)c[col*4+row]+=a[i*4+row]*b[col*4+i];return c;};
export function camera(eye,target,aspect,fov=1.1){const z=unit(sub(eye,target)),x=unit(cross([0,1,0],z)),y=cross(z,x);const view=new Float32Array([x[0],y[0],z[0],0,x[1],y[1],z[1],0,x[2],y[2],z[2],0,-dot(x,eye),-dot(y,eye),-dot(z,eye),1]);const f=1/Math.tan(fov/2),n=.1,far=100;const proj=new Float32Array([f/aspect,0,0,0,0,f,0,0,0,0,(far+n)/(n-far),-1,0,0,2*far*n/(n-far),0]);return multiply(proj,view);}
export class Geometry{
  data=[];
  triangle(a,b,c,color){const n=unit(cross(sub(b,a),sub(c,a))),col=Array.isArray(color)?color:rgb(color);for(const p of [a,b,c])this.data.push(...p,...n,...col);}
  box(x,y,z,w,h,d,color,angle=0){const ca=Math.cos(angle),sa=Math.sin(angle);const v=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,c])=>[x+a*w/2*ca-c*d/2*sa,y+b*h/2,z+a*w/2*sa+c*d/2*ca]);for(const [a,b,c,d]of [[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[3,7,6,2],[0,1,5,4]]){this.triangle(v[a],v[b],v[c],color);this.triangle(v[a],v[c],v[d],color);}}
  roundedBox(x,y,z,w,h,d,r,color,angle=0){
    const half=[w/2,h/2,d/2];r=Math.max(0,Math.min(r,...half.map(v=>v*.999)));
    if(!r)return this.box(x,y,z,w,h,d,color,angle);
    const inner=half.map(v=>v-r),col=Array.isArray(color)?color:rgb(color),ca=Math.cos(angle),sa=Math.sin(angle);
    const steps=half.map(v=>[-v,-v+r*.3,-v+r,v-r,v-r*.3,v]);
    const vertex=p=>{const q=p.map((v,i)=>Math.max(-inner[i],Math.min(inner[i],v))),n=unit(sub(p,q)),v=q.map((a,i)=>a+n[i]*r);return [x+v[0]*ca-v[2]*sa,y+v[1],z+v[0]*sa+v[2]*ca,n[0]*ca-n[2]*sa,n[1],n[0]*sa+n[2]*ca,...col];};
    for(const [axis,side,u,v] of [[0,-1,2,1],[0,1,1,2],[1,-1,0,2],[1,1,2,0],[2,-1,1,0],[2,1,0,1]]){
      const point=(i,j)=>{const p=[0,0,0];p[axis]=half[axis]*side;p[u]=steps[u][i];p[v]=steps[v][j];return vertex(p);};
      for(let i=0;i<5;i++)for(let j=0;j<5;j++){const a=point(i,j),b=point(i+1,j),c=point(i+1,j+1),d=point(i,j+1);this.data.push(...a,...b,...c,...a,...c,...d);}
    }
  }
  cylinder(x,y,z,r,h,color,sides=10){for(let i=0;i<sides;i++){const a=i/sides*Math.PI*2,b=(i+1)/sides*Math.PI*2;const p=[x+Math.cos(a)*r,y-h/2,z+Math.sin(a)*r],q=[x+Math.cos(b)*r,y-h/2,z+Math.sin(b)*r],t=[q[0],y+h/2,q[2]],s=[p[0],y+h/2,p[2]];this.triangle(p,t,q,color);this.triangle(p,s,t,color);this.triangle([x,y+h/2,z],t,s,color);}}
  orb(x,y,z,rx,ry,rz,color){const rings=5,sides=9;const point=(j,i)=>{const a=j/rings*Math.PI,b=i/sides*Math.PI*2;return [x+Math.sin(a)*Math.cos(b)*rx,y+Math.cos(a)*ry,z+Math.sin(a)*Math.sin(b)*rz];};for(let j=0;j<rings;j++)for(let i=0;i<sides;i++){const a=point(j,i),b=point(j+1,i),c=point(j+1,i+1),d=point(j,i+1);this.triangle(a,b,c,color);this.triangle(a,c,d,color);}}
}
