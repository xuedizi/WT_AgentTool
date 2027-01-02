// One negotiation per pair. The lower member ID owns all offers, including restarts.
// WS is ordered, but description application is asynchronous: serialize both SDP
// and candidates so an ICE candidate never races ahead of its remote description.
export function negotiateIce({peer, media, offerer, incremental, live, send, notify}) {
  const {pc} = peer;
  let round = 0, remoteRound = -1, announced = false;
  let pending = [], tail = Promise.resolve();
  const seen = new Set();

  function enqueue(work) {
    tail = tail.then(() => live() && work()).catch(() => {
      if (live()) notify('语音协商失败，请重新连接语音');
    });
    return tail;
  }

  function begin(next) {
    round = next;
    seen.clear();
    pending = [];
    announced = false;
  }

  if (incremental) pc.onicecandidate = ({candidate}) => {
    if (!candidate?.candidate || !live()) return;
    const ice = candidate.toJSON();
    if (ice.usernameFragment && !pc.localDescription?.sdp.includes('a=ice-ufrag:'+ice.usernameFragment+'\r\n')) return;
    if (!announced) pending.push(ice);
    else send({type:'voice.ice',round,candidate:ice});
  };

  async function describe(description) {
    if (!live()) return;
    await pc.setLocalDescription(description);
    if (!incremental) await media.gather(pc);
    if (!live()) return;
    // Send the original description in trickle mode. Candidates are sent separately.
    const sdp = incremental ? {type:description.type,sdp:description.sdp} : pc.localDescription.toJSON();
    send({type:'voice.signal',sdp,...(incremental ? {round} : {})});
    announced = true;
    for (const candidate of pending) send({type:'voice.ice',round,candidate});
    pending = [];
  }

  async function restart(expected) {
    if (!incremental || round !== expected || pc.signalingState !== 'stable' || remoteRound !== round) return;
    if (!offerer) return send({type:'voice.restart',round});
    begin(round+1);
    await describe(await pc.createOffer({iceRestart:true}));
  }

  async function receive({type,sdp,candidate,round:incoming}) {
    if (type === 'voice.restart') {
      if (offerer) await restart(incoming);
      return;
    }
    if (type === 'voice.ice') {
      if (!incremental || incoming !== round || remoteRound !== round || !candidate?.candidate) return;
      const key = JSON.stringify([candidate.sdpMid,candidate.sdpMLineIndex,candidate.candidate]);
      if (seen.has(key) || seen.size >= 128) return;
      seen.add(key);
      // One stale interface must not invalidate the other candidate paths.
      try { await pc.addIceCandidate(candidate); } catch { /* ICE state drives recovery */ }
      return;
    }
    if (type !== 'voice.signal') return;
    if (sdp?.type === 'offer' && !offerer && pc.signalingState === 'stable') {
      if (incremental && incoming !== remoteRound+1) return;
      if (incremental) begin(incoming);
      await pc.setRemoteDescription(sdp);
      if (!live()) return;
      remoteRound = round;
      const audio = pc.getTransceivers().find(t => t.receiver.track.kind === 'audio');
      if (!audio) throw Error('Missing voice receiver');
      audio.direction = 'sendrecv';
      peer.sender = audio.sender;
      await peer.sender.replaceTrack(media.stream?.getAudioTracks()[0] || null);
      if (live()) await describe(await pc.createAnswer());
    } else if (sdp?.type === 'answer' && offerer && pc.signalingState === 'have-local-offer') {
      if (incremental && (incoming !== round || remoteRound === round)) return;
      await pc.setRemoteDescription(sdp);
      remoteRound = round;
    }
  }

  if (offerer) enqueue(async () => describe(await pc.createOffer()));
  return {
    receive: message => enqueue(() => receive(message)),
    // Snapshot the round at disconnect, not when the debounce timer fires.
    // A remote restart during that grace period already covers this failure.
    get restart() {
      if (!incremental) return null;
      const expected = round;
      return () => enqueue(() => restart(expected));
    }
  };
}
