// Original shelf packaging. One shared print and one mesh set for all occupied tables.
function casePrint(B,scene) {
  const texture = new B.DynamicTexture('beer-print',{width:768,height:384},scene,true);
  const c = texture.getContext();
  c.fillStyle='#a11223';
  c.fillRect(0,0,768,384);
  c.fillStyle='#ebb970';
  for (const y of [17,356]) c.fillRect(0,y,768,5);
  c.fillStyle='#fff8ea';
  c.textAlign='center';
  c.font='bold 51px sans-serif';
  c.fillText('百 威  啤 酒',384,90);
  c.font='italic bold 118px Georgia, serif';
  c.fillText('Budweiser',384,225);
  c.font='bold 36px sans-serif';
  c.fillText('330 mL  ×  24     |     小瓶装',384,314);
  texture.update();
  const print = new B.StandardMaterial('beer-ink',scene);
  print.backFaceCulling=false;
  print.diffuseTexture=texture;
  print.emissiveColor=new B.Color3(.22,.22,.22);
  print.emissiveTexture=texture;
  print.specularColor=B.Color3.Black();
  return print;
}

function bottle(g,x,y,z) {
  const amber='#5c2916', cream='#fff0d5', red='#b21f2b';
  g.cylinder(x,y+.0675,z,.032,.135,amber,12);
  g.cylinder(x,y+.0755,z,.0325,.061,cream,12);
  g.cylinder(x,y+.0755,z,.033,.026,red,12);
  g.orb(x,y+.1315,z,.032,.036,.032,amber);
  g.cylinder(x,y+.1885,z,.0135,.069,amber,10);
  g.cylinder(x,y+.1805,z,.014,.031,red,10);
  g.cylinder(x,y+.1955,z,.0143,.008,cream,10);
  g.cylinder(x,y+.220,z,.016,.008,amber,12);
  g.cylinder(x,y+.224,z,.010,.001,'#160e09',12);
}

function crown(g,x,y,z) {
  g.cylinder(x,y,z,.017,.011,'#d6222e',12);
  g.cylinder(x,y+.006,z,.012,.001,'#fff0d5',12);
}

function bottles(g) {
  // The 24th bottle and its crown move independently of the other 23.
  for (let col=0; col<6; col++) for (let row=0; row<4; row++) {
    if (col===2 && row===0) continue;
    const x=(col-2.5)*.071, z=(row-1.5)*.073;
    bottle(g,x,.0105,z);
    crown(g,x,.2335,z);
  }
  for(let i=-2;i<=2;i++) g.box(.071*i,.098,0,.003,.173,.294,'#c8955e');
  for(let i=-1;i<=1;i++) g.box(0,.098,.073*i,.425,.173,.003,'#c8955e');
}

export function caseDisplay(B, scene, group) {
  const cases = new Map();
  let ink, prototype;
  function build(slot) {
    const name = 'beer-case-'+slot;
    const root = new B.TransformNode(name,scene);
    const shell = prototype ? prototype.clone(name+'-body',root) : group(name+'-body',g=>{
      g.box(0,.005,0,.438,.01,.31,'#ae7941');
      for(const s of [-1,1]){
        g.box(s*.216,.127,0,.006,.249,.31,'#9f1626');
        g.box(0,.127,s*.152,.426,.249,.006,'#9f1626');
        g.box(s*.212,.128,0,.003,.245,.30,'#cb9b66');
        g.box(0,.128,s*.148,.424,.245,.003,'#cb9b66');
      }
      bottles(g);
    });
    shell.parent=root;
    prototype ??= shell;
    ink ??= casePrint(B,scene);
    const flaps=[];
    for(const s of [-1,1]){
      for (const end of [false,true]) {
        const label=B.MeshBuilder.CreatePlane(name+'-print',{width:end ? .304 : .424,height:.239},scene);
        label.parent=root;
        label.material=ink;
        label.isPickable=false;
        label.position.set(end?s*.222:0,.127,end?0:s*.158);
        label.rotation.y=end ? s*Math.PI/2 : s>0 ? 0 : Math.PI;
      }
      const outer=group(name+'-outer',g=>{
        g.box(-s*.109,.002,0,.217,.005,.304,'#a61427');
        g.box(-s*.109,-.002,0,.217,.003,.304,'#c89b6d');
        g.box(-s*.199,.005,0,.031,.002,.303,'#d3a367');
      });
      const inner=group(name+'-inner',g=>g.box(0,0,-s*.075,.416,.005,.148,'#c89b6d'));
      outer.parent=inner.parent=root;
      outer.position.set(s*.219,.255,0);
      inner.position.set(0,.247,s*.153);
      flaps.push({outer,inner,s});
    }
    const drink=group(name+'-bottle',g=>bottle(g,0,0,0));
    const cap=group(name+'-crown',g=>crown(g,0,0,0));
    const opener=group(name+'-opener',g=>{
      for (const side of [-1,1]) g.box(.008,.005,side*.019,.062,.009,.006,'#e4dfd4');
      g.box(-.020,.003,0,.008,.01,.039,'#e4dfd4');
      g.box(.064,.006,0,.088,.011,.035,'#bc8947');
    });
    return {root,flaps,drink,cap,opener};
  }

  return (boxes=[])=>{
    for (const [slot,{root,drink,cap,opener}] of cases)
      if (!boxes.some(box=>box.key===slot))
        for (const part of [root,drink,cap,opener]) part.setEnabled(false);
    for (const box of boxes) {
      if (!cases.has(box.key)) cases.set(box.key,build(box.key));
      const {root,flaps,drink,cap,opener}=cases.get(box.key);
      drink.setEnabled(!!box.bottle);
      cap.setEnabled(!!(box.bottle?.cap || box.opener?.cap));
      opener.setEnabled(!!box.opener);
      if (box.bottle) {
        drink.position.set(...box.bottle.position);
        drink.scaling.setAll(box.scale);
        cap.scaling.setAll(box.scale);
        cap.position.copyFrom(drink.position);
        cap.position.y+=.223*box.scale;
        cap.rotation.setAll(0);
      }
      if (box.opener) {
        opener.position.set(...box.opener.position);
        opener.rotation.set(0,-box.opener.angle,box.opener.tilt);
        if (box.opener.cap) {
          cap.position.copyFrom(opener.position);
          cap.rotation.copyFrom(opener.rotation);
        }
      }
      root.setEnabled(true);
      root.position.set(...box.position);
      root.scaling.setAll(box.scale);
      root.rotation.y=-box.angle;
      for(const {outer,inner,s} of flaps){
        outer.rotation.z=-s*box.outer;
        inner.rotation.x=s*box.inner;
      }
    }
  };
}
