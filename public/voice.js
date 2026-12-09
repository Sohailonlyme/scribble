// Audio travels over the peer connections. The game server only relays connection details.
export function createRoomVoice(send) {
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
  let mic, me, players = [], generation = 0, processing = Promise.resolve();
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
    peer.pc.close();
    peer.audio.remove();
    peers.delete(id);
  }
  function reset() {
    generation++;
    stopMeter();
    mic?.getTracks().forEach(track => track.stop());
    mic = null;
    for (const id of peers.keys()) removePeer(id);
    seen.clear();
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
    for (const {audio} of peers.values()) audio.play().catch(() => {});
  };
  join.onclick = async () => {
    if (mic) {
      reset();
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
      reset();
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
  function peerFor(id) {
    if (peers.has(id)) return peers.get(id);
    const pc = new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.setAttribute('playsinline','');
    controls.querySelector('.voice-audio').append(audio);
    const peer = {pc,audio,pending:[],offered:false};
    peers.set(id,peer);
    for (const track of mic.getAudioTracks()) pc.addTrack(track,mic);
    pc.ontrack = event => {
      audio.srcObject = event.streams[0] || new MediaStream([event.track]);
      audio.play().catch(() => { status.textContent='Tap Voice to enable room audio.'; });
    };
    pc.onicecandidate = ({candidate}) => {
      if(candidate && mic) send('signal',{targetId:id,candidate:candidate.toJSON()}).catch(() => {});
    };
    pc.onconnectionstatechange = () => {
      if(pc.connectionState==='failed') status.textContent='Could not reach a player. Leave and rejoin voice to retry.';
    };
    return peer;
  }
  async function sync(signals, version) {
    if(!mic || version!==generation) return;
    for(const player of players.filter(p => p.voice && p.id!==me)) {
      const peer=peerFor(player.id);
      if(me<player.id && !peer.offered) {
        peer.offered=true;
        await peer.pc.setLocalDescription(await peer.pc.createOffer());
        await send('signal',{targetId:player.id,description:peer.pc.localDescription.toJSON()});
      }
    }
    for(const message of signals) {
      if(!mic || version!==generation || seen.has(message.id) || !players.some(p=>p.id===message.from && p.voice)) continue;
      seen.add(message.id);
      const {pc,pending}=peerFor(message.from);
      if(message.description) {
        await pc.setRemoteDescription(message.description);
        for(const candidate of pending.splice(0)) await pc.addIceCandidate(candidate);
        if(message.description.type==='offer') {
          await pc.setLocalDescription(await pc.createAnswer());
          await send('signal',{targetId:message.from,description:pc.localDescription.toJSON()});
        }
      } else if(message.candidate) {
        if(pc.remoteDescription) await pc.addIceCandidate(message.candidate);
        else pending.push(message.candidate);
      }
    }
  }
  function update(room,id) {
    me=id;
    players=room.players;
    if(!mic) return;
    for(const key of peers.keys()) if(!players.some(p=>p.id===key && p.voice)) removePeer(key);
    const version=generation;
    processing=processing.then(()=>sync(room.signals||[],version)).catch(()=>{if(mic) status.textContent='Voice connection interrupted. Rejoin to retry.';});
  }
  window.addEventListener('pagehide',reset);
  return {update,reset};
}
