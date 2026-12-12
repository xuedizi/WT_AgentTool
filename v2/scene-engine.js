// Composition root for the room's rendering engine.
export async function createSceneAdapter(canvas, options) {
  const { createBabylonAdapter } = await import('./babylon-adapter.js');
  return createBabylonAdapter(canvas, options);
}
