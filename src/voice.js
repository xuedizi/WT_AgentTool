export class VoiceSession{
  active=false;listening=false;stream=null;peers=new Map();volume=.8;
  constructor({onStatus}) {
    this.onStatus=onStatus;
    this.PeerConnection=globalThis.RTCPeerConnection;
    this.iceServers=[];
  }
  report(){const connected=[...this.peers.values()].filter(p=>p.pc.connectionState==='connected').length;this.onStatus({text:connected?`${this.active?'麦克风开启':'仅收听'} · 已连接 ${connected} 位客人`:this.listening?`${this.active?'麦克风已开启':'仅收听已就绪'}，等待语音连接`:'麦克风已关闭',connected:connected>0});}
  closePeer(id){const item=this.peers.get(id);if(item){item.pc.ontrack=null;item.pc.onconnectionstatechange=null;item.pc.oniceconnectionstatechange=null;item.pc.close();if(item.audio){item.audio.srcObject=null;item.audio.remove();}this.peers.delete(id);}}
  makePeer(id,remoteSession,awaitOffer=false){
    const pc=new this.PeerConnection({iceServers:this.iceServers,...this.rtcOptions});const sender=awaitOffer?null:pc.addTransceiver('audio',{direction:'sendrecv'}).sender;const item={pc,sender,audio:null,created:Date.now(),remoteSession,offerId:null};this.peers.set(id,item);
    if(this.stream&&sender)void sender.replaceTrack(this.stream.getAudioTracks()[0]);
    pc.ontrack=e=>{if(!item.audio){item.audio=document.createElement('audio');item.audio.autoplay=true;item.audio.volume=this.volume;item.audio.setAttribute('playsinline','');document.body.append(item.audio);}item.audio.srcObject=e.streams[0]||new MediaStream([e.track]);item.audio.play().catch(()=>this.onStatus({text:'浏览器阻止声音播放，请点击“恢复声音”',connected:false}));};
    pc.onconnectionstatechange=()=>{this.report();if(pc.connectionState==='failed')this.onStatus({text:'语音连接失败，将有限重试；跨网络可能需要 TURN',connected:false});};return item;
  }
  async gather(pc){if(pc.iceGatheringState==='complete')return;await new Promise(resolve=>{const finish=()=>{clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',changed);resolve();};const changed=()=>{if(pc.iceGatheringState==='complete')finish();};const timer=setTimeout(finish,6500);pc.addEventListener('icegatheringstatechange',changed);});}
  setVolume(value){this.volume=Math.max(0,Math.min(1,value));for(const p of this.peers.values())if(p.audio)p.audio.volume=this.volume;}
  resume(){for(const p of this.peers.values())p.audio?.play().catch(()=>{});}
}
