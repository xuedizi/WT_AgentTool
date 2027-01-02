// Executed inside the page. Never serialize track IDs, candidate addresses or errors.
export function playback() {
  const pcs = window.connections.filter(pc => pc.connectionState === 'connected');
  const elements = [...document.querySelectorAll('audio[playsinline]')];
  const receivers = pcs.flatMap(pc => pc.getReceivers()).map(r => r.track)
    .filter(t => t?.kind === 'audio' && t.readyState === 'live' && !t.muted);
  const tracks = elements.flatMap(el => el.srcObject?.getAudioTracks() || []);
  return {
    capture:window.micResult,
    ws:window.roomSocket?.readyState === 1, connected:pcs.length,
    sending:pcs.some(pc => pc.getSenders().some(s => s.track?.kind === 'audio' && s.track.readyState === 'live')),
    receiving:receivers.length, attached:elements.length,
    unique:new Set(tracks.filter(t=>receivers.includes(t))).size,
    playing:elements.filter(el=>!el.paused && !el.muted && !el.error && el.readyState>=2).length,
    errors:elements.filter(el=>el.error).length
  };
}

export function stage(row, expected) {
  if (!row.ws) return 'signalling';
  if (row.capture !== 'live') return 'capture';
  if (!row.connected) return 'connection';
  if (!row.sending) return 'publication';
  if (row.receiving !== expected) return 'reception';
  if (row.attached !== expected || row.unique !== expected) return 'attachment';
  if (row.errors || row.playing !== expected) return 'playback';
  return 'ready';
}

export async function inspect(groups) {
  const failures = [];
  await Promise.all(groups.map((g,room) => Promise.all(g.pages.map(async (page,seat) => {
    const row = await page.evaluate(playback);
    const reason = stage(row,g.pages.length-1);
    if (reason !== 'ready') failures.push({room:room+1, seat:seat+1, reason, ...row});
  }))));
  return failures;
}
