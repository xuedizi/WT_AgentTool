const MAX_PITCH = Math.PI / 3;
const RECENTER_MS = 200;

function wrap(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function createSceneCamera(onManualChange = () => {}) {
  let segment, hasFrame = false, manual = false, returning = null;
  let yaw = 0, pitch = 0, storyYaw = 0, storyPitch = 0, distance = 1;

  function setManual(next) {
    if (manual === next) return;
    manual = next;
    onManualChange(next);
  }

  function clear() {
    hasFrame = false;
    yaw = storyYaw = 0;
    pitch = storyPitch = 0;
    distance = 1;
    returning = null;
    setManual(false);
  }

  function apply(frame, time) {
    if (hasFrame && frame.cameraSegment !== segment) clear();
    segment = frame.cameraSegment;
    hasFrame = true;
    const [x, y, z] = frame.eye;
    const dx = frame.target[0] - x, dy = frame.target[1] - y, dz = frame.target[2] - z;
    const radius = Math.hypot(dx, dy, dz);
    if (radius > 1e-8) {
      const horizontal = Math.hypot(dx, dz);
      if (horizontal > 1e-8) storyYaw = Math.atan2(dx, -dz);
      storyPitch = Math.atan2(dy, horizontal);
      distance = radius;
    }
    if (returning && time >= returning.end) {
      returning = null;
      setManual(false);
    }
    if (!manual) {
      yaw = storyYaw;
      pitch = storyPitch;
      if (radius > 1e-8) return frame;
    } else if (returning) {
      // Consume the remaining angle over the remaining time, even as the story target moves.
      const fraction = Math.max(0, (time - returning.last) / (returning.end - returning.last));
      yaw = wrap(yaw + wrap(storyYaw - yaw) * fraction);
      pitch += (storyPitch - pitch) * fraction;
      returning.last = Math.max(time, returning.last);
    }
    const horizontal = distance * Math.cos(pitch);
    return {
      ...frame,
      target: [x + horizontal * Math.sin(yaw), y + distance * Math.sin(pitch), z - horizontal * Math.cos(yaw)]
    };
  }

  function drag(dx, dy, width, height) {
    if (!hasFrame || (!dx && !dy) || !(width > 0 && height > 0)) return;
    returning = null;
    yaw = wrap(yaw + dx * Math.PI / width);
    pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch - dy * Math.PI / (2 * height)));
    setManual(true);
  }

  function reset(time, reducedMotion = false) {
    if (!manual) return;
    if (reducedMotion) {
      returning = null;
      yaw = storyYaw;
      pitch = storyPitch;
      setManual(false);
    } else if (!returning) {
      returning = { last: time, end: time + RECENTER_MS };
    }
  }
  return { apply, drag, reset, clear };
}

export function bindScenePointers(canvas, { onDrag, onTap }) {
  const page = canvas.ownerDocument || canvas;
  const touches = new Set();
  let active = null;

  function inside(event) {
    const rect = canvas.getBoundingClientRect();
    return event.clientX >= rect.left && event.clientX < rect.right &&
      event.clientY >= rect.top && event.clientY < rect.bottom;
  }

  function cancel() {
    if (!active) return;
    const { id } = active;
    active = null;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  function trackDown(event) {
    if (event.pointerType !== 'touch') return;
    // A fresh primary touch starts a new sequence even after a browser interruption.
    if (event.isPrimary) touches.clear();
    touches.add(event.pointerId);
    if (!event.isPrimary || touches.size > 1) cancel();
  }

  function trackEnd(event) {
    touches.delete(event.pointerId);
  }

  function down(event) {
    if (active || !event.isPrimary || event.button !== 0 || !inside(event)) return;
    if (touches.size > (event.pointerType === 'touch' ? 1 : 0)) return;
    canvas.setPointerCapture(event.pointerId);
    active = {
      id: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, dragging: false,
      threshold: event.pointerType === 'mouse' ? 4 : 8
    };
  }

  function move(event) {
    if (active?.id !== event.pointerId) return;
    if (event.pointerType === 'mouse' && event.type === 'pointermove' && !(event.buttons & 1)) {
      cancel();
      return;
    }
    let dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (!active.dragging) {
      dx = event.clientX - active.startX;
      dy = event.clientY - active.startY;
      const travel = Math.hypot(dx, dy);
      if (travel <= active.threshold) return;
      const excess = (travel - active.threshold) / travel;
      dx *= excess;
      dy *= excess;
      active.dragging = true;
    }
    active.x = event.clientX;
    active.y = event.clientY;
    if (dx || dy) onDrag(dx, dy);
  }

  function up(event) {
    if (active?.id !== event.pointerId) return;
    move(event);
    const tapped = active && !active.dragging && inside(event);
    cancel();
    if (tapped) onTap(event);
  }

  function interrupt(event) {
    if (active?.id === event.pointerId) cancel();
  }

  // Observe additional contacts outside the canvas without taking over panel input.
  page.addEventListener('pointerdown', trackDown, true);
  page.addEventListener('pointerup', trackEnd, true);
  page.addEventListener('pointercancel', trackEnd, true);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', interrupt);
  canvas.addEventListener('lostpointercapture', interrupt);
  return {
    cancel,
    dispose() {
      cancel();
      page.removeEventListener('pointerdown', trackDown, true);
      page.removeEventListener('pointerup', trackEnd, true);
      page.removeEventListener('pointercancel', trackEnd, true);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', interrupt);
      canvas.removeEventListener('lostpointercapture', interrupt);
      touches.clear();
    }
  };
}
