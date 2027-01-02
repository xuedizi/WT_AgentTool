import {Geometry} from './geometry.js';
import {defaultLayout} from './scene-layout.js';
import {addRoomDetails,addVenueDetails} from './environment-details.js';
// Surface lift above room path y=0. Venue paths already carry their floor elevation.
export function roomSurfaceOffset([x,y,z]){
 if(y<-.2||Math.abs(x)>5.1||z< -4.15||z>4.2)return 0;
 return Math.abs(x)<=3.175&&z>=-2.325&&z<=3.225?.1005:.04;
}
export function buildRoom({photo=false,layout=defaultLayout}={}){
  const g=new Geometry();
  // A cutaway lounge, built entirely from native 3D geometry.
  g.box(0,-.18,0,10.5,.35,8.6,'#17171d');g.box(0,.015,0,10.2,.05,8.3,'#383039');
  for(let i=-8;i<=8;i++)g.box(i*.59,.045,0,.014,.01,8.1,'#514046');
  g.box(0,.07,.45,6.6,.04,5.8,'#24212b');g.box(0,.094,.45,6.35,.013,5.55,'#2d2830');
  g.box(-.9,1.9,-4.05,8.7,3.9,.15,'#29232b');g.box(4.99,1.9,-4.05,.52,3.9,.15,'#29232b');g.box(4.15,3.5,-4.05,1.2,.8,.15,'#29232b');
  for(let x=-5;x<=5;x+=.45)if(x<3.5||x>4.8)g.box(x,1.85,-3.95,.055,3.65,.07,'#44333c');
  g.box(0,3.75,-3.84,10.2,.045,.1,'#b99166');g.box(0,.23,-3.84,10.2,.06,.1,'#b99166');
  for(const x of [-5.13,5.13]){g.box(x,photo?1.05:1.9,-.1,.15,photo?2.15:3.9,8.1,'#29242d');g.box(x,2.14,-.4,.17,.04,7.2,'#ae8960');for(let z=-3.5;z<=2.7;z+=.8)g.box(x*.99,1.03,z,.18,1.9,.025,'#51404c');}
  g.box(0,2.5,-3.78,4.75,2.17,.18,'#bd9a6d');g.box(0,2.5,-3.66,4.6,2.03,.1,'#13151c');
  g.box(0,2.5,-3.59,4.45,1.9,.03,'#191a24');
  for(let i=0;i<12;i++){const x=(i-5.5)*.26;const h=.12+Math.sin(i*1.7)**2*.32;g.box(x,2.04,-3.56,.045,h,.03,'#785b50');}
  for(const x of [-2.86,2.86]){g.box(x,2.4,-3.64,.48,1.7,.3,'#15151b');for(const y of [1.98,2.53])g.orb(x,y,-3.45,.15,.15,.07,'#28232d');g.box(x,1.62,-3.44,.16,.025,.03,'#b58e62');}
  // Sofas face inward, behind the entrance presentation area.
  for(const x of [-3.87,3.87]){const sofa=new Geometry();sofa.box(x,.35,0,1.42,.55,5.1,'#271e29');sofa.roundedBox(x,.65,0,1.38,.28,5.0,.1,'#775563');sofa.roundedBox(x+Math.sign(x)*.48,1.05,0,.3,1.1,5.1,.11,'#60414f');for(const z of [-1.65,0,1.65]){sofa.roundedBox(x,.84,z,1.05,.12,1.55,.05,'#856172');sofa.roundedBox(x+Math.sign(x)*.37,1.2,z,.16,.8,1.53,.065,'#795362');}for(const z of [-2.5,2.5])sofa.roundedBox(x,.96,z,1.42,.5,.2,.08,'#513645');for(const z of [-2.25,2.25])sofa.box(x,.17,z,.9,.22,.12,'#a17c55');for(let i=2;i<sofa.data.length;i+=9)sofa.data[i]+=1.3;for(const value of sofa.data)g.data.push(value);}
  for(const pair of layout.seats.filter(pair=>pair.angle===Math.PI)){
    const x=(pair.guest[0]+pair.companion[0])/2;
    const width=Math.abs(pair.guest[0]-pair.companion[0])+.68;
    g.box(x,.4,3.13,width,.55,1.14,'#382734');
    g.roundedBox(x,.76,3.05,width-.015,.28,1.07,.09,'#826171');
    g.roundedBox(x,1.13,3.51,width,.98,.23,.09,'#765361');
  }
  // Low table: dark stone, soft brass perimeter.
  g.roundedBox(0,.38,.6,3.4,.55,1.95,.07,'#27252d');g.roundedBox(0,.69,.6,3.7,.09,2.16,.025,'#a98a64');g.roundedBox(0,.76,.6,3.65,.08,2.1,.025,'#3b3540');
  g.roundedBox(0,.807,.6,3.36,.012,1.85,.005,'#45404b');
  for(let i=0;i<3;i++)g.box(-.9+i*.8,.82,.45,.55,.015,.02,'#605361',.4);
  // Small stage, microphone and service console.
  g.cylinder(.25,.16,-2.7,.65,.18,'#332a35',24);g.cylinder(.25,.66,-2.7,.025,1.0,'#a99e99',8);g.orb(.25,1.2,-2.7,.07,.12,.07,'#38353b');
  const [sx,screenHeight,sz]=layout.consoleScreen;
  g.box(sx,.50,sz,.74,.92,.46,'#38303a');
  g.box(sx,1.00,sz,.94,.08,.59,'#ad8b64');
  g.box(sx,1.12,sz-.065,.15,.27,.12,'#252734');
  g.roundedBox(sx,screenHeight,sz,.93,.52,.10,.035,'#252734');

  // Entrance and warm wall lamps.
  for(const x of [3.53,4.77])g.box(x,1.55,-4.02,.07,3.15,.25,'#b49469');g.box(4.15,3.12,-4.02,1.3,.07,.25,'#b49469');
  for(const x of [-4.15,-3.4,3.4]){g.box(x,2.8,-3.69,.075,.7,.12,'#c9a574');g.box(x,2.83,-3.61,.19,.4,.13,'#d7b989');g.orb(x,2.8,-3.48,.25,.48,.06,'#7f5a4f');g.box(x,2.83,-3.39,.11,.38,.04,'#e4bf85');}
  for(const [x,z] of [[4.47,-2.8]]){g.cylinder(x,.34,z,.28,.55,'#605249');for(let i=0;i<9;i++){const a=i*2.4;g.box(x+Math.cos(a)*.17,.9+i%3*.14,z+Math.sin(a)*.17,.055,1.12,.055,'#4b5950');g.orb(x+Math.cos(a)*.32,1.45+i%3*.12,z+Math.sin(a)*.32,.22,.32,.09,i%2?'#536358':'#69715c');}}
  // Floating pendants frame the room without a roof obscuring the view.
  for(const x of [-2.5,2.5]){g.cylinder(x,4.05,.1,.012,.65,'#8c745c',6);g.cylinder(x,3.67,.1,.4,.12,'#b39469',12);g.cylinder(x,3.6,.1,.3,.04,'#e1c094',12);}
  if(!photo)g.box(0,1.9,4.16,10.5,3.9,.15,'#28232b');
  addRoomDetails(g,{photo});return g.data;
}
export function buildVenue(){
 const g=new Geometry(), brass='#b39a70', wall='#39313a', stone='#48404a', ink='#211b26';
 // The street entrance and reception share a promenade at -3.2 m.
 g.box(0,-3.32,11.56,13.6,.24,10.6,stone);
 g.box(0,2.02,14.57,14,3.20,.68,ink);
 for(const side of [-1,1]){
  g.box(side*4.5,-1.39,14.57,5,3.62,.68,wall);
 }
 g.box(-5,-1.4,10.5,.2,3.6,8.5,wall);
 g.box(0,-1.4,6.25,10.2,3.6,.2,wall);
 g.box(0,.45,10.5,10.2,.10,8.5,'#242027');

 // Reception, fluted counter, upholstered bench and low tea table.
 g.box(-2.62,-2.59,8,3.46,1.1,1.05,ink);
 for(const [y,w,h,d,color] of [[-3.12,3.4,.05,1.07,'#e4bf85'],[-2.12,3.52,.06,1.1,brass],
   [-2.06,3.64,.04,1.16,'#e4bf85'],[-1.99,3.7,.11,1.19,stone]])g.box(-2.62,y,8,w,h,d,color);
 g.box(-2.75,-1.79,8,.54,.29,.06,ink);
 g.box(-2.75,-1.93,8,.56,.035,.24,brass);
 g.box(-3.55,-3.06,12.94,2.35,.24,1.08,ink);
 g.roundedBox(-3.55,-2.82,12.94,2.35,.3,1.08,.1,'#e2c6ab');
 g.roundedBox(-3.55,-2.5,13.38,2.35,.75,.26,.1,'#e2c6ab');
 for(const x of [-4.63,-2.47])g.box(x,-2.68,12.94,.18,.57,1.08,'#c29b82');
 g.cylinder(-3.45,-2.99,11.68,.26,.4,brass,20);
 g.cylinder(-3.45,-2.76,11.68,.54,.07,stone,24);

 // Keep the stair pitch and landing on the original walking path.
 g.box(7.9,-3.34,11.61,2.2,.28,1.23,stone);
 g.box(7.8,-3.34,10.96,2,.28,.1,stone);
 for(let i=0;i<20;i++){
  const z=10.8-i*.4,h=-3.2+(i+1)*.16;
  g.box(7.8,h-.08,z,2.16,.16,.4,stone);
  g.box(7.8,h-.046,z+.201,2.12,.018,.01,'#ff6111');
 }
 for(const x of [6.76,8.84])for(let i=0;i<11;i++){
  const z=11-i*.8,h=-3.2+i*.32;
  g.box(x,h+.55,z,.045,1.1,.045,brass);
 }
 g.box(7.8,-.12,-.44,2.3,.24,6.88,stone);
 g.box(6.3,-.12,-4.99,5.6,.24,2.22,stone);
 g.box(9.02,1.8,-1.1,.15,3.8,9.7,wall);
 g.box(6.55,1.8,-.1,.15,3.8,6.6,wall);
 g.box(6.3,1.8,-6.13,5.6,3.8,.15,wall);
 g.box(7.8,3.67,-1.1,2.4,.10,9.6,'#242027');
 addVenueDetails(g);
 return g.data;
}
export function drawDoors(g,amount=0,front=0){
 const a=-amount*Math.PI/2,hx=3.58,hz=-4.05;
 g.box(hx+Math.cos(a)*.56,1.5,hz+Math.sin(a)*.56,1.12,3,.12,'#392936',a);
 g.box(hx+Math.cos(a)*.95,1.5,hz+Math.sin(a)*.95+.08,.04,.3,.05,'#d0ad79',a);
 for(const side of [-1,1]){
  const x=side*(1+front*.7);g.box(x,-1.4,14.7,1.95,3.6,.035,'#39424a');
  for(const dx of [-.96,.96])g.box(x+dx,-1.4,14.73,.03,3.6,.05,'#8c7353');
  for(const y of [-3.16,.36])g.box(x,y,14.73,1.95,.03,.05,'#8c7353');
  g.box(x-side*.78,-1.58,14.80,.045,1.12,.06,'#b39a70');
 }
}
