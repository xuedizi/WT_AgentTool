import {Geometry} from './geometry.js';

export function roomCeiling(){
 const g=new Geometry();
 g.box(0,4.10,0,10.4,.12,8.4,'#242027');
 for(const x of [-4.92,4.92]){g.box(x,3.96,0,.36,.28,8.1,'#302a31');g.box(x-Math.sign(x)*.21,3.86,0,.035,.028,7.7,'#ffe0a0');}
 for(const z of [-3.87,3.87]){g.box(0,3.96,z,9.7,.28,.34,'#302a31');g.box(0,3.86,z-Math.sign(z)*.20,9.35,.028,.035,'#ffe0a0');}
 g.box(0,4.015,0,6.3,.11,4.8,'#302a31');
 for(const x of [-3.18,3.18])g.box(x,3.96,0,.025,.025,4.8,'#8c7353');
 for(const z of [-2.43,2.43])g.box(0,3.96,z,6.38,.025,.025,'#8c7353');
 for(const x of [-2.4,0,2.4])for(const z of [-1.7,1.7]){g.cylinder(x,3.945,z,.095,.018,'#15151b',20);g.cylinder(x,3.933,z,.058,.012,'#f1d3a0',20);}
 // Recessed ventilation grilles; shallow and above circulation/head height.
 for(const x of [-4.35,4.35])for(let i=0;i<8;i++)g.box(x,3.946,-1.2+i*.055,.5,.015,.016,'#15151b');
 return g.data;
}

function tumbler(g,x,y,z){
 const sides=20,r=.048,inner=.044,h=.17;
 const point=(radius,height,angle)=>[x+Math.cos(angle)*radius,y+height,z+Math.sin(angle)*radius];
 for(let i=0;i<sides;i++){
  const a=i/sides*Math.PI*2,b=(i+1)/sides*Math.PI*2;
  const o0=point(r,0,a),o1=point(r,0,b),t0=point(r,h,a),t1=point(r,h,b),i0=point(inner,.012,a),i1=point(inner,.012,b),u0=point(inner,h,a),u1=point(inner,h,b);
  for(const tri of [[o0,t1,o1],[o0,t0,t1],[i0,i1,u1],[i0,u1,u0],[t0,u0,u1],[t0,u1,t1]])g.triangle(...tri,'#b9c2bd');
 }
 g.cylinder(x,y+.006,z,r,.012,'#b9c2bd',20);
}

export function addRoomDetails(g,{photo=false}={}){
 // Soft acoustic bays between walnut piers, entirely outside walking/seating space.
 for(const side of [-1,1]){
  if(!photo)for(const z of [-2.55,-.95,.65,2.25])g.roundedBox(side*5.015,2.20,z,.08,1.72,1.42,.035,'#51484a');
  for(const y of photo?[.48]:[.48,3.18])g.box(side*4.96,y,-.05,.045,.025,7.65,'#8c7353');
  for(const z of [-1.65,0,1.65]){
   g.box(side*3.87,.905,z+.72,1.00,.004,.006,'#60414f');
   g.box(side*4.08,1.57,z,.006,.006,1.40,'#60414f');
  }
  for(const z of [-.65,1.65,3.25])g.roundedBox(side*4.14,1.23,z,.15,.46,.43,.065,'#80634d',side*.08);
 }
 for(const x of [-2.2,-1.1,1.1,2.2])g.roundedBox(x,1.24,3.35,.46,.45,.16,.06,'#80634d');
 if(!photo){
  for(const x of [-3.7,-2.5,-1.3,0,1.3,2.5,3.7])g.roundedBox(x,2.45,4.055,1.08,1.45,.075,.04,'#67595a');
  g.box(0,1.64,3.995,9.7,.025,.035,'#8c7353');
 }
 // Screen recess/frame; a soft bezel and a discreet luminous line behind it.
 for(const x of [-2.42,2.42])g.box(x,2.5,-3.60,.025,2.25,.025,'#f1d3a0');
 for(const y of [1.38,3.62])g.box(0,y,-3.60,4.84,.025,.025,'#f1d3a0');
 // Tray and hollow glassware are intentionally small and stay within the existing table.
 g.roundedBox(.93,.842,.63,.72,.028,.46,.035,'#8c7353');
 tumbler(g,.73,.858,.65);tumbler(g,1.07,.858,.65);
 g.roundedBox(-1.08,.85,.72,.46,.065,.26,.025,'#67595a');
 g.box(-1.08,.887,.72,.25,.003,.045,'#e5ded0');
 // Narrow skirting gives walls/floor an actual junction instead of a floating flat plane.
 for(const side of [-1,1])g.box(side*5.015,.14,0,.045,.16,7.9,'#8c7353');
 g.box(-.9,.14,-3.955,8.6,.16,.035,'#8c7353');
}

export function addVenueDetails(g){
 // Reception front flutes and a stone overhang; retain original desk footprint.
 for(let i=0;i<20;i++)g.box(-4.65+i*.145,-2.54,8.565,.025,.96,.035,'#8c7353');
 g.roundedBox(-3.25,-1.91,8,3.30,.08,1.20,.03,'#45404b');
 g.box(-3.25,-3.10,8.57,2.9,.025,.025,'#ffe0a0');
 g.box(0,.45,10.5,10.2,.10,8.5,'#242027');
 for(const x of [-4.7,4.7])g.box(x,.31,10.5,.03,.025,7.9,'#ffe0a0');
 for(const x of [-2,0,2])for(const z of [9,12.5])g.cylinder(x,.387,z,.085,.02,'#f1d3a0',16);
 for(const x of [6.7,8.9]){
  // Continuous rail follows the exact existing stair-post tops.
  const dy=3.2,dz=-8,length=Math.hypot(dy,dz),half=.03;
  const side=[half,0,0],up=[0,-dz/length*half,dy/length*half];
  const corners=[];
  for(const p of [[x,-2.1,11],[x,1.1,3]])for(const [a,b]of [[-1,-1],[1,-1],[1,1],[-1,1]])corners.push(p.map((v,i)=>v+a*side[i]+b*up[i]));
  for(const [a,b,c,d]of [[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[3,7,6,2],[0,1,5,4]]){g.triangle(corners[a],corners[b],corners[c],'#8c7353');g.triangle(corners[a],corners[c],corners[d],'#8c7353');}
 }
 for(const x of [6.58,8.94]){g.box(x,.14,-.1,.04,.18,6.5,'#8c7353');g.box(x,3.45,-.1,.04,.035,6.5,'#ffe0a0');}
 // A continuous ceiling over the upstairs corridor; lightweight fixed geometry.
 g.box(7.8,3.67,-1.1,2.4,.10,9.6,'#242027');
 for(const z of [-4,-1,2]){g.cylinder(7.8,3.605,z,.075,.02,'#f1d3a0',16);}
}
