// Surface-specific response at architectural scale. Colors remain compatible with legacy geometry.
export function surfaceDefinition(color){
 const metal=['#b99166','#b39a70','#bd9a6d','#a98a64','#b49469','#b39469','#ad8b64','#c2a170','#d0ad79','#8c7353'];
 const wood=['#29232b','#29242d','#28232b','#44333c','#39313a','#4c3945'];
 const leather={'#775563':'#765c48','#60414f':'#503a2d','#856172':'#8a6b52','#795362':'#70513c','#513645':'#483226','#826171':'#806149','#765361':'#624633','#80634d':'#80634d','#5e4253':'#654b3a','#704b5e':'#795b44'};
 if(metal.includes(color))return {kind:'metal',metallic:.78,roughness:.34};
 if(wood.includes(color))return {kind:'wood',texture:'walnut',tint:'#ffffff',metallic:0,roughness:.55,normal:'wood',tiling:[.6,.35]};
 if(leather[color])return {kind:'leather',tint:leather[color],metallic:0,roughness:.52,normal:'leather'};
 if(['#2d2830','#24212b','#633c4d'].includes(color))return {kind:'carpet',texture:'carpet',tint:'#ffffff',metallic:0,roughness:.98,normal:'fabric',tiling:[1.25,1.25]};
 if(['#45404b','#3b3540','#383039','#48404a'].includes(color))return {kind:'stone',texture:'stone',tint:color==='#383039'?'#a59b91':'#ffffff',metallic:0,roughness:color==='#383039'?.48:.28,normal:'stone',tiling:[.62,.62],clearCoat:.2};
 if(['#51484a','#67595a'].includes(color))return {kind:'acoustic',metallic:0,roughness:.95,normal:'fabric'};
 if(['#ff1253','#14dab1','#ff6111','#ff922b','#419aff','#ffe0a0','#e4bf85','#e1c094','#f1d3a0'].includes(color))return {kind:'light',metallic:0,roughness:.5,emission:1.15};
 if(['#242027','#302a31'].includes(color))return {kind:'ceiling',metallic:0,roughness:.94};
 if(['#b9c2bd','#39424a'].includes(color))return {kind:'glass',metallic:0,roughness:.14};
 return {kind:'paint',metallic:0,roughness:.8};
}
export function roomLighting({stage='interaction',theme='amber',studio=false}={}){
 const dark=stage==='lights';
 return {fill:studio?.82:dark?.11:.46,key:dark?2:32,screen:dark?1.8:4.2,cove:dark?.18:1.15,
  accent:theme==='rose'?'#b77b9d':theme==='indigo'?'#777fc1':'#91a4c0'};
}
