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
 const g=new Geometry(),brass='#b39a70',wall='#39313a';
 // Pavement, façade and a visible ground floor entrance.
 g.box(0,-3.4,16,14,.3,10,'#27282e');for(let x=-6;x<7;x++)g.box(x,-3.235,16,.02,.01,9,'#444149');
 g.box(-4.1,-1.1,14.8,3.4,4.3,.3,wall);g.box(4.1,-1.1,14.8,3.4,4.3,.3,wall);g.box(0,1.25,14.8,12,.6,.4,'#211e26');
 g.box(0,.65,14.55,5.8,.75,.2,'#756047');g.box(0,.65,14.4,5.55,.58,.15,'#25212b');
 for(const x of [-2.3,2.3]){g.box(x,-1.1,14.55,.12,4.2,.2,brass);g.box(x,-1.0,15.3,.4,.2,1.4,'#3e3440');}
 // Ground-floor lobby with reception, warm panels, seating and stairs in full view.
 g.box(0,-3.3,10.4,10,.2,8.5,'#48404a');g.box(0,-3.18,10.6,3.2,.035,8,'#6d384a');
 g.box(-5,-1.4,10.5,.2,3.6,8.5,wall);g.box(0,-1.4,6.25,10.2,3.6,.2,wall);
 for(let z=7;z<14.5;z+=.7){g.box(-4.85,-1.3,z,.1,3.1,.055,brass);g.box(-4.7,-.4,z,.15,.65,.2,'#c4a273');}
 g.box(-3.25,-2.55,8,3.1,1.2,1.1,'#4c3945');g.box(-3.25,-1.92,8,3.3,.1,1.2,brass);g.box(-3.25,-1.83,8,.55,.05,.45,'#272734');
 g.roundedBox(-3.5,-2.8,12.6,2.3,.6,1.15,.09,'#5e4253');g.roundedBox(-3.5,-2.25,13,2.3,.75,.3,.08,'#704b5e');
 g.box(5.8,-3.3,11.2,2.4,.2,2.6,'#48404a');
 for(let i=0;i<20;i++){const z=10.8-i*.4,h=-3.2+(i+1)*.16;g.box(7.8,h-.08,z,2,.16,.42,i%2?'#66535b':'#584751');g.box(7.8,h+.012,z-.17,1.95,.018,.025,brass);}
 for(const x of [6.7,8.9])for(let i=0;i<11;i++){const z=11-i*.8,h=-3.2+i*.32;g.box(x,h+.55,z,.05,1.1,.05,brass);}
 // Landing and upstairs corridor connect to the actual lounge door.
 g.box(7.8,-.12,2.4,2.3,.22,1.8,'#4a3b46');g.box(7.8,-.12,-1.2,2.3,.22,8.2,'#493b47');g.box(6.4,-.12,-5,5.2,.22,2.2,'#493b47');
 g.box(9.02,1.8,-1.1,.15,3.8,9.7,wall);g.box(6.55,1.8,-.1,.15,3.8,6.6,wall);g.box(6.3,1.8,-6.13,5.6,3.8,.15,wall);
 for(let z=-5;z<4;z+=2){g.box(8.9,1.9,z,.12,.8,.2,'#dab17b');g.box(7.8,.015,z,1.4,.02,1.95,'#633c4d');}
 for(const x of [5.5,7.5]){g.box(x,2.3,-6,.45,.3,.05,brass);g.box(x,1.4,-6,.8,1.7,.08,'#28242f');}
 g.box(4.15,3.35,-4.5,.65,.23,.06,brass);
 addVenueDetails(g);return g.data;
}
export function drawDoors(g,amount=0,front=0){
 const a=-amount*Math.PI/2,hx=3.58,hz=-4.05;
 g.box(hx+Math.cos(a)*.56,1.5,hz+Math.sin(a)*.56,1.12,3,.12,'#392936',a);
 g.box(hx+Math.cos(a)*.95,1.5,hz+Math.sin(a)*.95+.08,.04,.3,.05,'#d0ad79',a);
 for(const side of [-1,1]){
  const x=side*(1+front*.7);g.box(x,-1.18,14.7,1.95,4,.035,'#39424a');
  for(const dx of [-.96,.96])g.box(x+dx,-1.18,14.73,.03,4,.05,'#8c7353');
  for(const y of [-3.16,.80])g.box(x,y,14.73,1.95,.03,.05,'#8c7353');
  g.box(x-side*.62,-1.18,14.80,.035,.42,.06,'#b39a70');
 }
}
