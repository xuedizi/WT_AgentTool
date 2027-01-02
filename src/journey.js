export const SOFA_SEATS=[[-3.65,-.73],[-3.65,.92],[-3.65,2.57],[-2.03,3.05],[1.27,3.05],[3.65,-.73],[3.65,.92],[3.65,2.57]];
export const seatAngle=seat=>seat<3?-Math.PI/2:seat>=5?Math.PI/2:Math.PI;
// The side benches face each other. The four rear sofa modules face the screen.
const sidePair = (side, guestZ, companionZ) => ({
  guest: [side * 3.65, guestZ], companion: [side * 3.65, companionZ], angle: side * Math.PI / 2
});
const rearPair = (guestX, companionX) => ({
  guest: [guestX, 3.05], companion: [companionX, 3.05], angle: Math.PI
});
export const LOUNGE_SEATS = [
  sidePair(-1, -0.73, 0.03), sidePair(1, -0.73, 0.03), rearPair(-2.03, -1.27),
  sidePair(-1, 0.70, 1.40), sidePair(1, 0.70, 1.40),
  sidePair(-1, 2.31, 3.00), sidePair(1, 2.31, 3.00),
  rearPair(-0.59, 0.09), rearPair(0.77, 1.45), rearPair(2.13, 2.81)
];
export const LINEUP=[[-1.3,0,-1.45],[0,0,-1.45],[1.3,0,-1.45]];
export const ARRIVAL_ROUTE=[[0,-3.2,12],[7.8,-3.2,11],[7.8,0,3],[7.8,0,-5],[4.15,0,-5],[4.15,0,-2.7],[2.7,0,-1.4]];
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
export function pathLength(points){return points.slice(1).reduce((sum,p,i)=>sum+distance(points[i],p),0);}
export function samplePath(points,d){
  if(!points.length)return {position:[0,0,0],angle:0};
  let remaining=Math.max(0,d),angle=0;
  for(let i=1;i<points.length;i++){const a=points[i-1],b=points[i],length=distance(a,b);angle=Math.atan2(-(b[0]-a[0]),b[2]-a[2]);if(remaining<=length)return {position:lerp(a,b,length?remaining/length:0),angle};remaining-=length;}
  return {position:[...points[points.length - 1]],angle};
}
