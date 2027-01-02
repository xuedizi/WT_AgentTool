export const microphoneStartFailure = '麦克风启动失败，请检查设备占用情况或切换输入设备后重试';

// Local Web Audio only. Test capture is never passed to a WebRTC sender.
export function mountSoundCheck(container) {
  const panel = document.createElement('div');
  panel.className = 'sound-check';
  const speaker = document.createElement('button');
  const mic = document.createElement('button');
  speaker.type = mic.type = 'button';
  speaker.textContent = '测试扬声器';
  const meter = document.createElement('meter');
  meter.setAttribute('aria-label', '麦克风电平');
  const message = document.createElement('p');
  message.setAttribute('role', 'status');
  panel.append(speaker, mic, meter, message);
  container.append(panel);

  let active, liveStream, opening = false;
  function stop(text = '') {
    const test = active;
    active = null;
    if (test) {
      clearTimeout(test.timeout);
      clearInterval(test.interval);
      test.track?.removeEventListener('ended', test.ended);
      test.owned?.getTracks().forEach(track => track.stop());
      void test.context.close();
    }
    meter.value = 0;
    meter.hidden = true;
    speaker.disabled = opening || !!liveStream;
    speaker.title = liveStream ? '请先静音再测试扬声器' : '';
    mic.textContent = liveStream ? '查看电平' : '测试麦克风';
    message.textContent = text;
  }
  stop();

  function begin() {
    stop();
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    const test = { context: new Context() };
    active = test;
    speaker.disabled = true;
    // Includes stalled audio startup and permission prompts. Late grants are discarded.
    test.timeout = setTimeout(() => stop('测试超时，请重试'), 15000);
    return test;
  }

  speaker.onclick = async () => {
    if (liveStream) return;
    let test;
    try {
      test = begin();
      const ctx = test.context;
      await ctx.resume();
      if (active !== test) return;
      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.06;
      tone.connect(gain);
      gain.connect(ctx.destination);
      tone.start();
      tone.stop(ctx.currentTime + 0.45);
      message.textContent = '正在播放测试音…';
      clearTimeout(test.timeout);
      test.timeout = setTimeout(() => stop('未听到短音？请检查系统音量和输出设备。'), 600);
    } catch {
      if (!test || active === test) stop('无法播放测试音，请检查浏览器声音设置。');
    }
  };

  mic.onclick = async () => {
    if (active?.mic) return stop();
    let test;
    try {
      test = begin();
      test.mic = true;
      mic.textContent = '停止测试';
      message.textContent = liveStream ? '正在读取通话电平…' : '等待麦克风授权，仅在本机测试。';
      const ctx = test.context;
      await ctx.resume();
      if (active !== test) return;
      const stream = liveStream || await navigator.mediaDevices.getUserMedia({audio:true, video:false});
      if (active !== test) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      if (!liveStream) test.owned = stream;
      test.track = stream.getAudioTracks()[0];
      if (!test.track || test.track.readyState === 'ended') throw Error('No microphone');
      test.ended = () => stop('麦克风已断开，请检查输入设备。');
      test.track.addEventListener('ended', test.ended);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const samples = new Uint8Array(analyser.fftSize);
      let detected = false;
      meter.hidden = false;
      message.textContent = liveStream ? '通话中，显示 5 秒电平。' : '请说话，测试 5 秒，不发送到房间。';
      test.interval = setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
        const rms = Math.sqrt(sum / samples.length);
        meter.value = Math.min(1, rms * 5);
        detected ||= rms > 0.01;
      }, 80);
      clearTimeout(test.timeout);
      test.timeout = setTimeout(() => stop(detected ? '检测到声音。' : '未检测到明显声音，请检查输入设备。'), 5000);
    } catch (error) {
      if (!test || active === test) {
        if (error.name === 'NotReadableError') stop(microphoneStartFailure+'。');
        else if (error.name === 'NotAllowedError') stop('未获得麦克风权限，仍可仅收听。');
        else stop('无法测试麦克风，请检查设备和浏览器设置。');
      }
    }
  };

  return {
    stop,
    setOpening(value) {
      opening = value;
      mic.disabled = opening;
      speaker.disabled = opening || !!liveStream;
    },
    setStream(stream) {
      liveStream = stream;
      stop();
    }
  };
}
