import {encodeInkStart} from './ink.js';

// Reuse voice connections when available. Drawing alone needs no microphone.
export function createRoomVoice(send,receivePreview) {
  const controls = document.createElement('div');
  controls.className = 'voice-controls';
  controls.innerHTML = '<button class="voice-toggle" aria-label="Room voice chat" aria-expanded="false">Voice</button><div class="voice-menu" hidden><strong>Room voice chat</strong><small role="status">Microphone off</small><button class="voice-join">Join voice</button><button class="voice-mute" hidden>Mute mic</button><div class="voice-audio"></div></div>';
  document.querySelector('#game-bar').append(controls);
  const toggle = controls.querySelector('.voice-toggle');
  const menu = controls.querySelector('.voice-menu');
  const join = controls.querySelector('.voice-join');
  const mute = controls.querySelector('.voice-mute');
  const status = controls.querySelector('small');
  const peers = new Map(), seen = new Set();
  let mic, me, generation = 0;
  let audioContext, meterTimer, lastVoice = false, lastSignal = 0, lastLoud = 0;
  function announce(active) {
    const now = Date.now();
    if (active === lastVoice && (!active || now-lastSignal<1800)) return;
    lastVoice = active;
    lastSignal = now;
    send('speaking', {active}).catch(() => {});
  }
  function stopMeter() {
    clearInterval(meterTimer);
    if (audioContext) audioContext.close().catch(() => {});
    audioContext = null;
    lastVoice = false;
    lastLoud = lastSignal = 0;
  }
  function startMeter() {
    const AudioMeterContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioMeterContext) return;
    try {
      audioContext = new AudioMeterContext();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 1024;
      audioContext.createMediaStreamSource(mic).connect(analyser);
      audioContext.resume().catch(() => {});
      const samples = new Float32Array(analyser.fftSize);
      meterTimer = setInterval(() => {
        const track = mic?.getAudioTracks()[0];
        if (!track?.enabled || track.readyState !== 'live') { announce(false); return; }
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for(const x of samples) energy += x*x;
        if(Math.sqrt(energy/samples.length) > .016) lastLoud = Date.now();
        announce(Date.now()-lastLoud < 450);
      },100);
    } catch { stopMeter(); }
  }
  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peer.pc.onicecandidate = null;
    if(peer.channel)peer.channel.onmessage=null;
    peer.pc.close();
    peer.audio?.remove();
    peers.delete(id);
  }
  function preview(line){
    if(!peers.size||line.tool==='fill'||navigator.connection?.saveData)return;
    const end=line.points.length;
    if(line.previewEnd===end)return;
    const now=performance.now();
    // Limit fan-out on a phone in a full room. A dropped preview is repaired
    // by the normal WebSocket stream, so never queue behind audio or old ink.
    clearTimeout(line.previewTimer);
    const wait=Math.max(12,peers.size*3)-(now-(line.previewTime||0));
    if(!line.finished&&line.previewEnd&&wait>0){
      line.previewTimer=setTimeout(()=>preview(line),Math.ceil(wait));
      return;
    }
    let data;
    for(const {channel,direct} of peers.values()){
      if(!direct||channel?.readyState!=='open'||channel.bufferedAmount)continue;
      if(!data){
        const start=Math.max(0,end-12,(line.previewEnd||0)-1);
        data=encodeInkStart(line.turnId,{...line,points:line.points.slice(start)},end);
        line.previewTime=now;
        line.previewEnd=end;
      }
      try{channel.send(data);}catch{ /* The server already has this segment. */ }
    }
  }
  function reset(voiceOnly=false) {
    generation++;
    stopMeter();
    mic?.getTracks().forEach(track => track.stop());
    mic = null;
    for(const [id,peer] of peers)if(!voiceOnly||!peer.previewTurn)removePeer(id);
    if(!voiceOnly)seen.clear();
    status.textContent = 'Microphone off';
    join.textContent = 'Join voice';
    join.disabled = false;
    mute.hidden = true;
    mute.textContent = 'Mute mic';
    toggle.textContent = 'Voice';
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  }
  toggle.onclick = () => {
    menu.hidden = !menu.hidden;
    toggle.setAttribute('aria-expanded', String(!menu.hidden));
    for (const {audio} of peers.values()) audio?.play().catch(() => {});
  };
  join.onclick = async () => {
    if (mic) {
      reset(true);
      await send('voice', {enabled:false}).catch(() => {status.textContent='Voice connection interrupted.'});
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      status.textContent = 'Voice needs HTTPS and a browser with microphone access.';
      return;
    }
    const request = ++generation;
    join.disabled = true;
    try {
      const captured = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true},video:false});
      if (request !== generation) { captured.getTracks().forEach(t => t.stop()); return; }
      mic = captured;
      await send('voice', {enabled:true});
      if (request !== generation) return;
      startMeter();
      join.textContent = 'Leave voice';
      mute.hidden = false;
      toggle.textContent = 'Voice ●';
      status.textContent = 'Microphone on';
    } catch (error) {
      if (request !== generation) return;
      reset(true);
      toggle.click();
      status.textContent = error.name === 'NotAllowedError' ? 'Microphone permission denied. Allow it in your browser to join.' : 'Could not connect the microphone. Check your input and try again.';
    } finally { if(request === generation) join.disabled = false; }
  };
  mute.onclick = () => {
    const track = mic?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    if (!track.enabled) { lastLoud=0; announce(false); }
    mute.textContent = track.enabled ? 'Mute mic' : 'Unmute mic';
    status.textContent = track.enabled ? 'Microphone on' : 'Microphone muted';
  };
  function createPeer(id,previewTurn) {
    const pc = new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
    const peer={pc,previewTurn,pending:[],queue:Promise.resolve()};
    peers.set(id,peer);
    peer.signal=payload=>{
      if(peers.get(id)===peer)return send('signal',{targetId:id,previewTurn,...payload});
    };
    function attach(channel){
      if(channel.label!=='ink-preview-v1'||peer.channel)return channel.close();
      peer.channel=channel;
      channel.binaryType='arraybuffer';
      channel.onmessage=event=>{
        if(peer.direct&&peers.get(id)===peer)receivePreview(id,event.data);
      };
    }
    if(me<id){
      try{attach(pc.createDataChannel('ink-preview-v1',{ordered:false,maxRetransmits:0}));}
      catch{ /* Audio-only implementations use the normal game stream. */ }
    }else pc.ondatachannel=event=>attach(event.channel);
    if(!previewTurn){
      const audio=document.createElement('audio');
      peer.audio=audio;
      audio.autoplay=true;
      audio.setAttribute('playsinline','');
      controls.querySelector('.voice-audio').append(audio);
      for(const track of mic.getAudioTracks())pc.addTrack(track,mic);
      pc.ontrack=event=>{
        audio.srcObject=event.streams[0]||new MediaStream([event.track]);
        audio.play().catch(()=>{status.textContent='Tap Voice to enable room audio.';});
      };
      pc.onconnectionstatechange=()=>{
        if(pc.connectionState==='failed')status.textContent='Could not reach a player. Leave and rejoin voice to retry.';
      };
    }
    pc.onicecandidate=({candidate})=>{
      if(candidate)peer.signal({candidate:candidate.toJSON()})?.catch(()=>{});
    };
    // Signal each connection independently so a slow viewer cannot block others.
    if(me<id)enqueue(peer,async()=>{
      await pc.setLocalDescription(await pc.createOffer());
      await peer.signal({description:pc.localDescription.toJSON()});
    });
    return peer;
  }
  function enqueue(peer,task){
    peer.queue=peer.queue.then(task).catch(()=>{
      if(!peer.previewTurn&&mic&&peer.pc.signalingState!=='closed'){
        status.textContent='Voice connection interrupted. Rejoin to retry.';
      }
    });
  }
  async function applySignal(peer,message){
    const {pc,pending}=peer;
    if(message.description){
      await pc.setRemoteDescription(message.description);
      for(const candidate of pending.splice(0))await pc.addIceCandidate(candidate);
      if(message.description.type==='offer'){
        await pc.setLocalDescription(await pc.createAnswer());
        await peer.signal({description:pc.localDescription.toJSON()});
      }
    }else if(message.candidate){
      if(pc.remoteDescription)await pc.addIceCandidate(message.candidate);
      else pending.push(message.candidate);
    }
  }
  function update(room,id) {
    me=id;
    if(!window.RTCPeerConnection)return;
    const self=room.players.find(player=>player.id===me);
    const direct=self?.direct&&['choosing','drawing'].includes(room.phase);
    const desired=new Map();
    for(const player of room.players){
      if(player.id===me)continue;
      const audio=mic&&self?.voice&&player.voice;
      const preview=direct&&player.direct&&(room.drawerId===me||room.drawerId===player.id);
      if(audio||preview)desired.set(player.id,{turn:audio?null:room.turnId,preview});
    }
    for(const [key,peer] of peers)if(desired.get(key)?.turn!==peer.previewTurn)removePeer(key);
    for(const [key,{turn,preview}] of desired){
      try{
        const peer=peers.get(key)||createPeer(key,turn);
        peer.direct=preview;
      }catch{removePeer(key);}
    }
    for(const message of room.signals||[]){
      const peer=peers.get(message.from);
      if(!peer||peer.previewTurn!==(message.previewTurn||null)||seen.has(message.id))continue;
      seen.add(message.id);
      if(seen.size>400)seen.delete(seen.values().next().value);
      enqueue(peer,()=>applySignal(peer,message));
    }
  }
  window.addEventListener('pagehide',()=>reset());
  return {update,reset,preview};
}
