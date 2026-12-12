// Recreate the additive sprites and pools of light omitted by the glTF exporter.
function createHalos(B, scene, parent) {
  const falloff = new B.DynamicTexture('hall-falloff', 128, scene, false);
  const ctx = falloff.getContext();
  const radial = ctx.createRadialGradient(64, 64, 0, 64, 64, 63);
  for (const [stop, alpha] of [[0, 'ff'], [.16, 'a0'], [.38, '49'], [.67, '13'], [1, '00']]) {
    radial.addColorStop(stop, '#ffffff' + alpha);
  }
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, 128, 128);
  falloff.hasAlpha = true;
  falloff.update();

  function glow(name, alpha) {
    const material = new B.StandardMaterial(name, scene);
    material.disableLighting = true;
    material.opacityTexture = falloff;
    material.alphaMode = B.Engine.ALPHA_ADD;
    material.alpha = alpha;
    material.backFaceCulling = false;
    return material;
  }
  const halo = glow('hall-halo', .78);
  const wash = glow('hall-wash', .88);
  const honey = glow('hall-honey', .74);
  honey.emissiveColor = B.Color3.FromHexString('#ff9935');
  function patch(x, y, z, size, material) {
    const plane = B.MeshBuilder.CreatePlane(material.name, {size}, scene);
    plane.parent = parent;
    plane.position.set(x, y, z);
    plane.material = material;
    plane.isPickable = false;
    if (material === halo) plane.billboardMode = B.Mesh.BILLBOARDMODE_ALL;
    else plane.rotation.x = Math.PI / 2;
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) patch(side * 5.78, 8.55, -12 + i * 4, 2.55, halo);
    for (let i = 0; i < 4; i++) {
      const x = side * (1.1 + i * 1.33);
      patch(x, 10.26, -12.5, 1.6, halo);
      patch(x, 1.25, -14.75, 1.75, halo);
    }
    for (let i = 0; i < 5; i++) patch(side * 4.1, .018, -6.3 + i * 4.13, 5.6, i % 2 ? honey : wash);
  }
  return {halo, wash};
}

// Effects that a static glTF cannot carry. All resources belong to the room scene.
export function createHallEffects(B, scene, root) {
  const effects = new B.TransformNode('hall-lighting', scene);
  effects.parent = root;
  const color = B.Color3.FromHexString;
  const cool = {beam: color('#2c83ff'), spot: color('#266dff'), halo: color('#479eff'), wash: color('#298eff')};
  const gold = {beam: color('#ff9530'), spot: color('#ff6828'), halo: color('#ff9b45'), wash: color('#ff9143')};
  const beams = [], spots = [];
  const surfaces = new Map(), seen = new Set();
  let screen, sky;
  // The tall gold bottle stands intersect a seated sightline. Only hide the
  // tabletop decorations immediately in front of the introduction camera.
  const decorations = [];
  let previousSeat;
  for (const mesh of root.getChildMeshes()) {
    const {x, y, z} = mesh.getBoundingInfo().boundingBox.centerWorld;
    if (Math.abs(Math.abs(x) - 3.22) < .7 && y > .79 && y < 1.85 && z > -8 && z < 12) {
      decorations.push({mesh, x, z});
    }
    const mat = mesh.material;
    if (!mat || seen.has(mat)) continue;
    seen.add(mat);
    if (!mat.unlit) {
      // Only the hall architecture needs the four extra accent lights.
      mat.maxSimultaneousLights = 8;
      continue;
    }
    if (mat.alpha < 1) continue;
    // The sign and wall paintings are also unlit textures. Keep their original colours.
    if (mat.albedoTexture && Math.abs(z + 15.52) < .05 && Math.abs(y - 5.93) < .05) {
      screen = mat;
      sky = mat.albedoTexture;
    } else if (mat.albedoColor.b > mat.albedoColor.r) {
      const amber = color(mat.albedoTexture ? '#ffba87' : '#ffdfae').toLinearSpace(true);
      surfaces.set(mat, {base: mat.albedoColor, amber});
    }
  }
  // The original CanvasTexture uses a bottom-left UV origin, unlike the baked GLB.
  const sunset = new B.Texture('./assets/textures/changle-sunset.png', scene, false, true);
  const {halo, wash} = createHalos(B, scene, effects);
  for (const side of [-1, 1]) {
    for (const [x, y, z, intensity, range] of [[3.4, 2, -9.1, 86, 11], [4, 1.85, 4, 20, 6]]) {
      const spot = new B.PointLight('hall-spot', new B.Vector3(side * x, y, z), scene);
      spot.parent = effects;
      spot.range = range;
      spot.intensity = intensity;
      spots.push(spot);
    }
  }
  let previousWarm;
  const ramp = new B.DynamicTexture('beam-falloff', {width: 8, height: 128}, scene, false);
  const ctx = ramp.getContext();
  const gradient = ctx.createLinearGradient(0, 0, 0, 128);
  gradient.addColorStop(0, '#ffffffed');
  gradient.addColorStop(1 / 3, '#ffffff33');
  gradient.addColorStop(2 / 3, '#ffffff15');
  gradient.addColorStop(1, '#ffffff00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 8, 128);
  ramp.hasAlpha = true;
  ramp.update();
  const shaft = new B.StandardMaterial('stage-beams', scene);
  shaft.disableLighting = true;
  shaft.opacityTexture = ramp;
  shaft.alphaMode = B.Engine.ALPHA_ADD;
  shaft.backFaceCulling = false;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const beam = B.MeshBuilder.CreateCylinder('hall-beam', {
        diameterTop: .108, diameterBottom: 2.04, height: 11.5, tessellation: 18, cap: B.Mesh.NO_CAP
      }, scene);
      beam.parent = effects;
      beam.bakeTransformIntoVertices(B.Matrix.Translation(0, -5.75, 0));
      beam.position.set(side * 5.8, 8.6, -8 + i * 4);
      beam.material = shaft;
      beam.isPickable = false;
      beams.push({beam, side, i});
    }
  }
  const polished = B.MeshBuilder.CreateGround('hall-polish', {width:16, height:40}, scene);
  polished.position.set(0, 0, 4);
  polished.parent = effects;
  polished.isPickable = false;
  const stone = new B.StandardMaterial('hall-mirror', scene);
  stone.disableLighting = true;
  stone.alpha = .33;
  const mirror = new B.MirrorTexture('hall-reflection', 512, scene, true);
  mirror.mirrorPlane = new B.Plane(0, -1, 0, .01);
  // Keep the reflection pass limited to the architecture and seating.
  mirror.renderList = root.getChildMeshes().filter(m => m.getTotalVertices() && !m.isDescendantOf(effects) &&
    m.material?.alpha === 1 && m.getBoundingInfo().boundingBox.extendSizeWorld.length() > .25);
  stone.reflectionTexture = mirror;
  polished.material = stone;
  return (frame, renderer) => {
    const seat = frame.presentationSeat;
    if (seat !== previousSeat) {
      for (const {mesh, x, z} of decorations) {
        mesh.isVisible = !(seat && x * seat[0] > 0 && Math.abs(z - seat[1]) < 1.85);
      }
      previousSeat = seat;
    }
    const warm = !!frame.warm;
    const palette = warm ? gold : cool;
    if (warm !== previousWarm) {
      shaft.emissiveColor = palette.beam;
      halo.emissiveColor = palette.halo;
      wash.emissiveColor = palette.wash;
      for (const spot of spots) spot.diffuse = palette.spot;
      for (const [material, tint] of surfaces) material.albedoColor = warm ? tint.amber : tint.base;
      previousWarm = warm;
    }
    // Retain the blue landscape until the warm texture is ready, even on a slow connection.
    if (screen) {
      const landscape = warm && sunset.isReady() ? sunset : sky;
      if (screen.albedoTexture !== landscape) screen.albedoTexture = landscape;
    }
    const pulse = frame.dance ? Math.cos(frame.dance.beat) : 0;
    shaft.alpha = frame.dance ? .47 + .12 * pulse : .25;
    renderer.fill.intensity = .74;
    renderer.key.diffuse.set(1, warm ? .66 : .82, warm ? .36 : .80);
    renderer.key.position.set(0, 8, 3);
    renderer.key.intensity = 130;
    renderer.accent.position.set(0, 3.5, -10.7);
    renderer.accent.diffuse = palette.spot;
    renderer.accent.intensity = 52 + 15 * pulse;
    renderer.lobby.position.set(0, 3.6, 18.8);
    renderer.lobby.intensity = 45;
    for (const {beam, side, i} of beams) {
      beam.rotation.x = .16 * Math.sin(frame.time * .32 + i * 3);
      beam.rotation.z = -side * (.44 + .31 * Math.sin(frame.time * .43 + i * 1.9));
    }
  };
}
