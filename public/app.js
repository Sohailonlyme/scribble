import './mobile.js';
import {encodeInk,encodeInkStart,decodeInk} from './ink.js';
import {createInkPreview} from './preview.js';
import {createRoomVoice} from './voice.js';
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store={get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set(k,v){localStorage.setItem(k,JSON.stringify(v))}};
let avatar=store.get('avatar',[3,0,0]),session=null,state=null,stream=null,color='#000000',secondary='#ffffff',size=12,tool='pen',stroke=null,renderKey='',muted=new Set(),selectedPlayer=null;
let prefs=store.get('preferences',{volume:70,dark:false,pressure:false,bubbles:0,keyboard:false,layout:'English',chatPosition:'bottom',keys:{pen:'b',fill:'f',undo:'u',clear:'c'}});
// Existing profiles predate the switch. Preserve a player's explicit opt-out.
prefs.direct??=true;
const supportsDirect=!!(window.RTCPeerConnection&&window.WebSocket);
const homeDirect=$('#home-direct');
homeDirect.closest('label').hidden=!supportsDirect;
homeDirect.onchange=()=>{
  prefs.direct=homeDirect.checked;
  savePrefs();
};
const avatarHTML=(a=[0,0,0],owner=false)=>`<div class="avatar">${['color','eyes','mouth'].map((k,i)=>`<div class="${k}" style="background-position:${(a[i]%10)*100/9}% ${Math.floor(a[i]/10)*100/9}%"></div>`).join('')}${owner?'<div class="owner"></div>':''}</div>`;
function redrawAvatar(){ $('.avatar-customizer .container').innerHTML=avatarHTML(avatar);store.set('avatar',avatar);}
$('.input-name').value=store.get('name','');$('.container-name-lang select').value=store.get('language','0');redrawAvatar();
const avatarCounts=[28,57,51];
$$('.arrow[data-avatar-index]').forEach(el=>{el.setAttribute('role','button');el.tabIndex=0;el.setAttribute('aria-label',`${el.classList.contains('left')?'Previous':'Next'} ${['color','eyes','mouth'][el.dataset.avatarIndex]}`);const click=()=>{let i=+el.dataset.avatarIndex;avatar[i]=(avatar[i]+(el.classList.contains('left')?-1:1)+avatarCounts[i])%avatarCounts[i];redrawAvatar()};el.onclick=click;el.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')click()}});
$('.randomize').onclick=()=>{avatar=avatarCounts.map(n=>Math.floor(Math.random()*n));redrawAvatar()};$('.randomize').setAttribute('role','button');$('.randomize').tabIndex=0;$('.randomize').setAttribute('aria-label','Randomize your avatar');$('.randomize').onkeydown=e=>{if(e.key==='Enter')$('.randomize').click()};
$('.logo-big .avatar-container').innerHTML=Array.from({length:8},()=>avatarHTML(avatarCounts.map(n=>Math.floor(Math.random()*n)))).join('');
$$('.logo-big .avatar').forEach(el=>el.onclick=()=>{el.classList.remove('clicked');void el.offsetWidth;el.classList.add('clicked')});
let tutorial=0;const pages=$$('#tutorial .page');function showTutorial(i){tutorial=i;pages.forEach((el,n)=>el.classList.toggle('active',n===i));$$('#tutorial .dot').forEach((el,n)=>el.classList.toggle('active',n===i))}
$('#tutorial .navigation').innerHTML=`<div class="dots">${pages.map((_,i)=>`<button class="dot" aria-label="Tutorial step ${i+1}"><span class="inner"></span></button>`).join('')}</div>`;
$$('#tutorial .dot').forEach((el,i)=>el.onclick=()=>showTutorial(i));showTutorial(0);setInterval(()=>{if(!session)showTutorial((tutorial+1)%pages.length)},6000);
function sound(name) {
  if (!prefs.volume) return;
  const clip = new Audio('/audio/' + name + '.ogg');
  clip.volume = prefs.volume / 100;
  clip.play().catch(() => {});
}
function toast(text){let el=$('#toast');if(!el){el=document.createElement('div');el.id='toast';el.setAttribute('role','status');document.body.append(el)}el.textContent=text;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),3500)}
async function api(path,data){const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.error||'Request failed'),{status:response.status});return result}
async function action(type,data={}){
  const current=session,phase=state?.phase,turn=state?.turnId;
  if(!current)return;
  try{return await api('/api/action',{...current,type,...data})}
  catch(error){
    if(session!==current||state?.phase!==phase||state?.turnId!==turn)return;
    if(type==='start'){
      const note=$('#room-start-status');
      if(error.message!=='Cannot start')note.textContent=error.status?error.message:'Couldn’t connect. Tap Start to retry.';
    }else if(!['leave','choose','undo','clear'].includes(type)){
      console.warn('Room action failed',type,error.message);
    }
  }
}
async function join(isPrivate=false){$('#join-status').textContent='';const name=$('.input-name').value.trim()||'Player';store.set('name',name);store.set('language',$('.container-name-lang select').value);$('#load').style.display='block';try{session=await api('/api/join',{name,avatar,private:isPrivate,room:isPrivate?undefined:new URLSearchParams(location.search).get('room'),language:+$('.container-name-lang select').value,clientId:store.get('clientId',null)||(()=>{const id=Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16)).join('-');store.set('clientId',id);return id})()});sessionStorage.setItem('skribblSession',JSON.stringify(session));connect();}catch(e){$('#join-status').textContent=e.status?e.message:'Connection interrupted. Try joining again.'}finally{$('#load').style.display='none'}}
let awaitingSnapshot=false;
function resumeInk(){
  awaitingSnapshot=false;
  for(const [id,line] of localInk){
    if(line.turnId!==state.turnId||state.phase!=='drawing'||state.drawerId!==session.playerId){
      localInk.delete(id);
      if(stroke===line)stroke=null;
      continue;
    }
    line.sent=state.strokes.find(s=>s.id===id)?.points.length||0;
  }
  // Reconcile all cursors before sending any buffered strokes on the new socket.
  if(window.WebSocket&&stream instanceof WebSocket)flushInk();
  else for(const line of localInk.values())transmit(line);
}
function connect(fallback=false,attempt=0) {
  stream?.close();
  $('#home').style.display='none';
  $('#game').style.display='flex';
  document.body.classList.add('in-game');
  keyboard();
  history.replaceState(null,'',`?room=${session.roomId}`);
  const current=session;
  awaitingSnapshot=current.transport==='ws';
  const query=new URLSearchParams({room:current.roomId,player:current.playerId,token:current.token,liveVersion:2});
  // Hosted proxies can buffer event streams. One outstanding read at a time
  // also prevents an older canvas snapshot from overtaking a newer one.
  if(current.transport==='poll'||(!current.transport&&!['localhost','127.0.0.1'].includes(location.hostname))) {
    const controller=new AbortController();
    let timer;
    stream={close(){controller.abort();clearTimeout(timer)}};
    async function read(){
      let delay=280;
      try {
        const response=await fetch('/api/state?'+query,{cache:'no-store',signal:controller.signal});
        if(session!==current||controller.signal.aborted)return;
        if([403,404].includes(response.status)){leave(false);return;}
        if(!response.ok)throw Error();
        const snapshot=await response.json();
        if(session===current&&!controller.signal.aborted)update(snapshot);
      } catch { delay=850; }
      if(session===current&&!controller.signal.aborted)timer=setTimeout(read,delay);
    }
    read();
    return;
  }
  if(!fallback&&current.transport==='ws'&&window.WebSocket){
    const socket=new WebSocket(location.origin.replace(/^http/,'ws')+'/api/live');
    stream=socket;
    socket.binaryType='arraybuffer';
    let ready=false;
    const timeout=setTimeout(()=>socket.close(),10000);
    socket.onopen=()=>socket.send(JSON.stringify({...current,liveVersion:2,inkVersion:2,direct:supportsDirect&&prefs.direct}));
    socket.onmessage=event=>{
      if(stream!==socket)return;
      clearTimeout(timeout);
      if(event.data instanceof ArrayBuffer){
        const {revision,turnId,...part}=decodeInk(new DataView(event.data));
        if(part.offset)part.id=state?.strokes.at(-1)?.id;
        else if(turnId!==state?.turnId)return;
        return receiveInk({revision,stroke:part});
      }
      const packet=JSON.parse(event.data);
      if(packet.type==='removed')return leave(false);
      if(!packet.state)return receivePacket(packet);
      if(packet.type==='reset'){localInk.clear();stroke=null;renderKey='';}
      if(!ready&&state?.turnId!==packet.state.turnId){localInk.clear();stroke=null;renderKey='';}
      update(packet.state);
      if(!ready&&session===current){
        ready=true;
        socket.inkVersion=packet.inkVersion||0;
        resumeInk();
      }
    };
    socket.onclose=event=>{
      clearTimeout(timeout);
      if(stream!==socket||session!==current)return;
      if(event.code===1008)return leave(false);
      awaitingSnapshot=true;
      const failures=ready?0:attempt+1;
      setTimeout(()=>{
        if(stream===socket&&session===current)connect(failures>=3,failures);
      },Math.min(2000,200*2**failures));
    };
    return;
  }
  stream=new EventSource('/api/events?'+query);
  const events=stream;
  events.addEventListener('packet',e=>{
    if(current===session&&events===stream)receivePacket(JSON.parse(e.data));
  });
  events.addEventListener('state',e=>{
    if(current!==session||events!==stream)return;
    update(JSON.parse(e.data));
    if(awaitingSnapshot)resumeInk();
  });
  stream.addEventListener('removed',()=>{if(current===session)leave(false)});
}
function leave(notify=true){chatQueue=Promise.resolve();voice.reset();preview.reset();localInk.clear();stroke=null;votePending=false;if(notify)action('leave');stream?.close();stream=null;session=null;state=null;sessionStorage.removeItem('skribblSession');history.replaceState(null,'','/');$('#home').style.display='flex';$('#game').style.display='none';document.body.classList.remove('in-game');keyboard();closeModal();}
$('.button-play').onclick=()=>join(false);$('.button-create').onclick=()=>join(true);$('.input-name').onkeydown=e=>{if(e.key==='Enter')join(false)};
$('#game-logo a').onclick=e=>{e.preventDefault();leave()};
const settingMap={slots:'slots',language:'language',drawtime:'drawtime',rounds:'rounds',mode:'mode',wordcount:'wordcount',hints:'hints',customwords:'customwords',customwordsonly:'customOnly'};
let lobby;
function saveSettings(current){
  current.queue=current.queue.then(async()=>{
    if(current.session!==session||state?.phase!=='lobby')return;
    const settings={...current.pending};
    if(!Object.keys(settings).length)return;
    if(!await action('settings',{settings}))return;
    for(const [key,value] of Object.entries(settings)){
      if(current.pending[key]===value)delete current.pending[key];
    }
  });
  return current.queue;
}
for(const [id,key] of Object.entries(settingMap)){
  const el=$(`#item-settings-${id}`);
  el.onchange=()=>{
    lobby.pending[key]=el.type==='checkbox'?el.checked:el.tagName==='SELECT'?Number(el.value):el.value;
    saveSettings(lobby);
  };
}
$('#button-start-game').onclick=async()=>{
  if(state?.phase!=='lobby'||state.hostId!==session?.playerId||lobby.starting)return;
  const current=lobby;
  current.starting=true;
  const button=$('#button-start-game');
  button.disabled=true;
  for(const id of Object.keys(settingMap))$(`#item-settings-${id}`).disabled=true;
  $('#room-start-status').textContent='';
  try{
    await saveSettings(current);
    if(session!==current.session||state?.phase!=='lobby')return;
    if(Object.keys(current.pending).length){
      $('#room-start-status').textContent='Settings could not be saved. Tap Start to retry.';
      return;
    }
    await action('start');
  }finally{
    current.starting=false;
    if(session===current.session){
      button.disabled=state?.phase!=='lobby'||state?.hostId!==session?.playerId;
      for(const id of Object.keys(settingMap))$(`#item-settings-${id}`).disabled=button.disabled;
    }
  }
};
async function copyInvite(){try{await navigator.clipboard.writeText(`${location.origin}/?room=${session.roomId}`);toast('Invite link copied!')}catch{$('#input-invite').select();document.execCommand('copy');toast('Invite link selected')}}
$('#copy-invite').onclick=copyInvite;$('.link-overlay').onclick=()=>$('.link-overlay').style.display='none';
let chatQueue=Promise.resolve();
function sendChat(text,privateTurn){
  const current=session;
  const turn=state?.turnId;
  const phase=state?.phase;
  const payload={...current,type:'chat',text,privateTurn,chatPhase:phase,turnId:turn,actionId:crypto.randomUUID?.()||String(Math.random())};
  chatQueue=chatQueue.then(async()=>{
    let delay=150;
    while(session===current&&state?.turnId===turn&&state.phase===phase){
      try{await api('/api/action',payload);return;}
      catch(error){
        if(error.status&&error.status!==429&&error.status<500)return;
        await new Promise(resolve=>setTimeout(resolve,delay));
        delay=Math.min(1500,delay*2);
      }
    }
  });
}
$$('.chat-form').forEach(form=>{
  const input=$('input',form);
  let composing=false;
  input.addEventListener('compositionstart',()=>{composing=true});
  input.addEventListener('compositionend',()=>{composing=false});
  $('.chat-send',form).addEventListener('pointerdown',event=>event.preventDefault());
  form.onsubmit=e=>{
    e.preventDefault();
    const text=input.value.trim();
    if(!text||composing)return;
    sendChat(text,input.dataset.privateTurn);
    input.value='';
    $('.characters',form).textContent='';
  };
  input.oninput=()=>{$('.characters',form).textContent=`${input.value.length}/100`};
});
function setChatAudience(restricted){
  for(const input of $$('.chat-form input')){
    const turn=restricted?state.turnId:'';
    if(input.dataset.privateTurn&&input.dataset.privateTurn!==turn){
      input.value='';
      $('.characters',input.form).textContent='';
    }
    input.dataset.privateTurn=turn;
    input.classList.toggle('restricted',restricted);
    input.placeholder=restricted?'Drawer and correct guessers only':state.phase==='drawing'?'Type your guess here...':'Type a message...';
  }
}
function chatRow(message){
  const {kind,text,author,value}=message;
  const rating=kind==='rating'?(value===-1?' disliked':' liked'):'';
  const body=author?`<strong>${esc(author)}:</strong>${esc(text.slice(author.length+1))}`:esc(text);
  const label=message.restricted?'<span class="private-label">Private</span> ':'';
  return `<p data-id="${esc(message.id)}" class="${esc(kind)}${rating}${label?' restricted':''}">${label}${body}</p>`;
}
function renderChat(previousId){
  const chat=$('#game-chat .chat-content');
  const msgs=state.messages.filter(m=>!muted.has(m.playerId));
  const key=msgs.map(m=>m.id).join(',');
  if(chat.dataset.key===key)return;
  const atBottom=chat.scrollHeight-chat.scrollTop-chat.clientHeight<60;
  const last=msgs.at(-1);
  if(chat.children.length===100&&chat.firstElementChild.dataset.id!==msgs[0]?.id)chat.firstElementChild.remove();
  if(last&&chat.children.length===msgs.length-1&&chat.lastElementChild?.dataset.id===msgs.at(-2)?.id){
    chat.insertAdjacentHTML('beforeend',chatRow(last));
  }else chat.innerHTML=msgs.map(chatRow).join('');
  chat.dataset.key=key;
  if(atBottom)chat.scrollTop=chat.scrollHeight;
  const bubbles=$('.bubbles');
  if(state.phase==='reveal'||last?.restricted)bubbles.replaceChildren();
  else if(previousId&&last&&last.id!==previousId&&prefs.bubbles!==2&&!(prefs.bubbles===1&&state.drawerId===session.playerId)){
    bubbles.innerHTML=`<p>${esc(last.text)}</p>`;
    clearTimeout(renderChat.timer);
    renderChat.timer=setTimeout(()=>bubbles.replaceChildren(),2500);
  }
}
function receivePacket(packet){
  if(!state||packet.revision<=state.revision)return;
  if(packet.type==='ink')return receiveInk(packet);
  state.revision=packet.revision;
  switch(packet.type){
    case 'edit':
      if(packet.turnId!==state.turnId)return;
      if(packet.edit==='undo')state.strokes.pop();
      else state.strokes=[];
      preview.sync(state,true);
      renderKey='';
      redraw();
      break;
    case 'tick':
      state.timeLeft=packet.timeLeft;
      $('#game-clock .text').textContent=state.timeLeft;
      if(state.phase==='drawing'&&state.timeLeft<=5)sound('tick');
      if(!state.word&&state.mask!==packet.mask)$('#game-word .word').textContent=packet.mask;
      state.mask=packet.mask;
      break;
    case 'chat':{
      const previous=state.messages.at(-1)?.id;
      state.messages.push(packet.message);
      if(state.messages.length>100)state.messages.shift();
      renderChat(previous);
      break;
    }
    case 'signal':
      voice.update({...state,signals:[packet.signal]},session.playerId);
      break;
    case 'speaking':{
      const player=state.players.find(p=>p.id===packet.id);
      if(!player||player.speaking===packet.active)return;
      player.speaking=packet.active;
      renderPlayers();
      break;
    }
  }
}
function renderPlayers(){
const me=session.playerId;
const list=$('#game-players .players-list');
const rosterKey=JSON.stringify([state.players.map(p=>[p.id,p.name,p.avatar,p.guessed,p.score,p.speaking,p.voice]),state.phase,state.drawerId,state.hostId,[...muted]]);
if(list.dataset.key!==rosterKey){list.dataset.key=rosterKey;list.innerHTML=state.players.map((p,i)=>`<div class="player ${i%2?'odd':''} ${p.guessed&&state.phase==='drawing'?'guessed':''} ${p.speaking?'speaking':''}" data-player="${esc(p.id)}" role="button" tabindex="0"><div class="player-background"></div><div class="player-rank">#${1+state.players.filter(o=>o.score>p.score).length}</div><div class="player-info"><div class="player-name ${p.id===me?'me':''}">${esc(p.name)}${p.id===me?' (You)':''}</div>${p.speaking?'<span class="voice-bars" aria-label="Speaking"><i></i><i></i><i></i></span>':''}<div class="player-score">${p.score} points</div></div><div class="player-avatar-container">${avatarHTML(p.avatar,p.id===state.hostId)}${p.id===state.drawerId&&state.phase==='drawing'?'<img class="drawing-pen" src="/img/pen.gif" alt="Drawing">':''}</div>${muted.has(p.id)?'<span class="muted-badge">Muted</span>':''}</div>`).join('');
$$('[data-player]').forEach(el=>{el.onclick=()=>playerModal(el.dataset.player);el.onkeydown=e=>{if(e.key==='Enter')el.click()}});
}
}
function update(next){if(state&&Number(next.revision)<Number(state.revision))return;const previous=state;if(previous?.phase!==next.phase)$('#room-start-status').textContent='';const snapshot=!!next.strokes;next.strokes??=previous?.strokes||[];state=next;if(!state.players.some(p=>p.id===session.playerId)){leave(false);return}if(previous?.phase!==state.phase||previous?.turnId!==state.turnId){votePending=false;if(state.phase!=='drawing')localInk.clear();if(state.phase==='drawing')sound('roundStart');if(state.phase==='reveal')sound(state.players.some(p=>p.guessed)?'roundEndSuccess':'roundEndFailure');stroke=null;renderKey=''}
if(previous && state.players.length!==previous.players.length)sound(state.players.length>previous.players.length?'join':'leave');
if(previous && state.phase==='drawing' && state.timeLeft<=5 && state.timeLeft!==previous.timeLeft)sound('tick');
if(previous && state.phase==='drawing' && state.players.some(p=>p.guessed&&!previous.players.find(q=>q.id===p.id)?.guessed))sound('playerGuessed');
preview.sync(next,snapshot);
voice.update(next,session.playerId);
const me=session.playerId,drawer=state.players.find(p=>p.id===state.drawerId),isDrawer=state.drawerId===me,host=state.hostId===me;
$('#game-clock .text').textContent=state.timeLeft??0;$('#game-round .text').textContent=`Round ${state.round||1} of ${state.settings.rounds}`;
$('#game-word .description').textContent=state.phase==='lobby'?'WAITING':state.phase==='choosing'?'CHOOSING':isDrawer&&state.phase==='drawing'?'DRAW THIS':'GUESS THIS';$('#game-word .word').textContent=state.phase==='lobby'?'':(state.word||state.mask||'');
const wordLabel=$('#game-word .word');
wordLabel.dataset.lengths=wordLabel.textContent.split(/[\s-]+/).filter(Boolean).map(part=>part.length).join(' ');
renderPlayers();
const privateChat=(state.phase==='choosing'&&isDrawer)||
  (state.phase==='drawing'&&(isDrawer||state.players.find(p=>p.id===me)?.guessed));
setChatAudience(privateChat);
renderChat(previous?.messages.at(-1)?.id);
if(lobby?.session!==session)lobby={session,queue:Promise.resolve(),pending:{},starting:false};
for(const [id,key] of Object.entries(settingMap)){
  const el=$(`#item-settings-${id}`);
  el.disabled=!host||lobby.starting;
  if(document.activeElement===el||Object.hasOwn(lobby.pending,key))continue;
  if(el.type==='checkbox')el.checked=!!state.settings[key];
  else el.value=state.settings[key]??'';
}
$('#input-invite').value=`${location.origin}/?room=${state.id||session.roomId}`;$('#button-start-game').disabled=lobby.starting||!host||state.phase!=='lobby';$('#button-start-game').textContent=host?'Start!':'Waiting for the owner…';
const overlay=$('#game-canvas .overlay'),content=$('#game-canvas .overlay-content');const show=state.phase!=='drawing';overlay.classList.toggle('show',show);content.style.top=show?'0':'-100%';
if(previous?.phase!==state.phase)$$('#game-canvas .overlay-content > div').forEach(el=>el.classList.remove('show'));$('#game-canvas .room').classList.toggle('show',state.phase==='lobby');
if(state.phase==='choosing'&&(previous?.phase!=='choosing'||previous.drawerId!==state.drawerId||JSON.stringify(previous.choices)!==JSON.stringify(state.choices))){const text=$('#game-canvas .overlay-content > .text');text.classList.add('show');text.textContent=isDrawer?'Choose a word':`${drawer?.name||'A player'} is choosing a word!`;const words=$('#game-canvas .words');words.classList.add('show');words.innerHTML=(state.choices||[]).map(w=>`<button class="word">${esc(w)}</button>`).join('');$$('button',words).forEach(b=>b.onclick=()=>action('choose',{word:b.textContent}))}
if(state.phase==='reveal'){const el=$('#game-canvas .reveal');el.classList.add('show');$('.word',el).textContent=state.word;$('.reason',el).textContent=state.reason||'Time is up!';$('.player-container',el).innerHTML=[...state.players].sort((a,b)=>(b.gain||0)-(a.gain||0)).map(p=>`<div class="player"><span class="name">${esc(p.name)}</span><span class="score${p.gain?'':' zero'}">${p.gain?'+'+p.gain:'0'}</span></div>`).join('')}
if(state.phase==='results'){const el=$('#game-canvas .result');el.classList.add('show');const ranks=[...state.players].sort((a,b)=>b.score-a.score);$('.winner-name',el).textContent=ranks[0]?.name||'';$('.winner-text',el).textContent=' is the winner!';[1,2,3].forEach((n)=>{const p=ranks[n-1];$(`.podest-${n}`,el).innerHTML=p?`<div class="avatar-container">${avatarHTML(p.avatar,n===1)}</div><div class="border"><strong>#${n} ${esc(p.name)}</strong><div>${p.score} points</div></div>`:''});
  $('.ranks',el).innerHTML=ranks.slice(3).map((p,i)=>`<span>#${i+4} ${esc(p.name)} — ${p.score}</span>`).join('');

}
$('#game-canvas').classList.toggle('is-drawing',isDrawer&&state.phase==='drawing');$('#game-wrapper').classList.toggle('toolbar-hidden',!isDrawer||state.phase!=='drawing');$('#game-rate').style.display=!isDrawer&&state.phase==='drawing'&&!votePending&&!Object.hasOwn(state.likes||{},me)?'flex':'none';
if(!snapshot)return;
for(const remote of state.strokes||[]){const local=localInk.get(remote.id);if(local?.finished&&remote.points.length>=local.points.length)localInk.delete(remote.id)}
const key=JSON.stringify(state.strokes);if(key!==renderKey){renderKey=key;redraw()}
}
const canvas=$('#game-canvas canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
function flood(x,y,hex){
  const {width,height}=canvas;
  const image=ctx.getImageData(0,0,width,height);
  const pixels=image.data;
  const start=Math.min(height-1,Math.round(y))*width+Math.min(width-1,Math.round(x));
  const target=pixels.slice(start*4,start*4+4);
  const color=hex.match(/[a-f\d]{2}/gi).map(value=>parseInt(value,16));
  color.push(255);
  if(color.every((value,i)=>value===target[i]))return;

  // Mark on insertion so even a full-board fill queues each pixel only once.
  const seen=new Uint8Array(width*height);
  const stack=new Uint32Array(width*height);
  let size=0;
  function add(index){
    if(seen[index])return;
    seen[index]=1;
    const offset=index*4;
    for(let i=0;i<4;i++)if(Math.abs(pixels[offset+i]-target[i])>=24)return;
    stack[size++]=index;
  }
  add(start);
  while(size){
    const index=stack[--size];
    const offset=index*4;
    for(let i=0;i<4;i++)pixels[offset+i]=color[i];
    const column=index%width;
    if(column>0)add(index-1);
    if(column<width-1)add(index+1);
    if(index>=width)add(index-width);
    if(index<seen.length-width)add(index+width);
  }
  ctx.putImageData(image,0,0);
}
function paint(s,offset=0,context=ctx){
  const first=s.points[0];
  if(s.tool==='fill')return flood(first.x,first.y,s.color);
  context.strokeStyle=s.color;
  context.fillStyle=s.color;
  context.lineWidth=s.width;
  context.lineCap='round';
  context.lineJoin='round';
  if(!offset){
    context.beginPath();
    context.arc(first.x,first.y,s.width/2,0,Math.PI*2);
    context.fill();
  }
  for(let i=Math.max(1,offset);i<s.points.length;i++){
    context.beginPath();
    context.moveTo(s.points[i-1].x,s.points[i-1].y);
    context.lineTo(s.points[i].x,s.points[i].y);
    context.stroke();
  }
}
const preview=createInkPreview(canvas,paint);
const localInk=new Map();
let drawingQueue=Promise.resolve(), votePending=false;
function redraw(){
  ctx.fillStyle='#ffffff';
  ctx.fillRect(0,0,800,600);
  const remoteIds=new Set();
  for(const remote of state?.strokes||[]){
    remoteIds.add(remote.id);
    const local=localInk.get(remote.id);
    paint(local&&local.points.length>=remote.points.length?local:remote);
  }
  for(const local of localInk.values())if(!remoteIds.has(local.id))paint(local);
}
function point(e){
  const r=canvas.getBoundingClientRect();
  return {x:Math.round(Math.max(0,Math.min(800,(e.clientX-r.left)*800/r.width))),y:Math.round(Math.max(0,Math.min(600,(e.clientY-r.top)*600/r.height)))};
}
function receiveInk({stroke:part,revision}){
  if(!state||revision<=state.revision)return;
  state.revision=revision;
  renderKey='';
  let line=state.strokes.at(-1);
  if(!part.offset){
    line={...part,points:[]};
    state.strokes.push(line);
  }
  if(line?.id!==part.id||line.points.length!==part.offset)return connect(true);
  line.points.push(...part.points);
  const local=localInk.get(part.id);
  if(local){
    if(local.finished&&line.points.length===local.points.length)localInk.delete(part.id);
  }else{
    paint(line,part.offset);
    preview.confirm(line);
  }
}
let inkTimer=0;
function flushInk(force=false){
  clearTimeout(inkTimer);
  inkTimer=0;
  const socket=stream;
  if(awaitingSnapshot||!window.WebSocket||!(socket instanceof WebSocket)||socket.readyState!==WebSocket.OPEN)return;
  for(const line of localInk.values()){
    while(line.sent<line.points.length){
      // Leave points in the stroke while the radio drains. The next frame
      // then carries a batch instead of adding more tiny frames to the queue.
      if(!force&&socket.bufferedAmount>512){
        inkTimer=setTimeout(flushInk,12);
        return;
      }
      const offset=line.sent;
      const points=line.points.slice(offset,offset+300);
      if(!offset&&socket.inkVersion===2){
        socket.send(encodeInkStart(line.turnId,{...line,points}));
        socket.strokeId=line.id;
      }else if(offset&&socket.inkVersion&&socket.strokeId===line.id){
        socket.send(encodeInk(offset,points));
      }else{
        socket.send(JSON.stringify({type:'draw',turnId:line.turnId,
          stroke:{id:line.id,offset,points,color:line.color,width:line.width,tool:line.tool}}));
        socket.strokeId=line.id;
      }
      line.sent+=points.length;
    }
  }
}
function transmit(line) {
  if(awaitingSnapshot)return;
  if(window.WebSocket&&stream instanceof WebSocket){
    flushInk();
    if(line===stroke&&stream.inkVersion===2&&line.sent===line.points.length)voice.preview(line);
    return;
  }
  if(line.queued || line.sent>=line.points.length)return;
  line.queued=true;
  const current=session;
  drawingQueue=drawingQueue.then(async()=>{
    while(session===current && localInk.has(line.id) && state?.phase==='drawing' && line.sent<line.points.length){
      const offset=line.sent;
      const points=line.points.slice(offset,offset+300);
      const payload={...current,type:'draw',actionId:line.id+':'+offset,stroke:{id:line.id,offset,points,color:line.color,width:line.width,tool:line.tool}};
      try{await api('/api/action',payload);line.sent+=points.length;}
      catch(error){
        if(error.status && error.status<500 && error.status!==409 && error.status!==429){localInk.delete(line.id);redraw();break;}
        await new Promise(resolve=>setTimeout(resolve,350));
      }
    }
  }).finally(()=>{line.queued=false;});
}
canvas.oncontextmenu=e=>e.preventDefault();
canvas.onpointerdown=e=>{
  if(stroke||!state||state.phase!=='drawing'||state.drawerId!==session.playerId)return;
  if(e.pointerType!=='touch')e.preventDefault();
  canvas.setPointerCapture(e.pointerId);
  const id=Array.from(crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('');
  stroke={turnId:state.turnId,id,pointer:e.pointerId,points:[point(e)],color:e.button===2?secondary:color,width:prefs.pressure&&e.pointerType==='pen'?Math.min(64,Math.max(2,size*e.pressure*2)):size,tool,sent:0};
  // Wait for touch movement or release before committing a mark. A second
  // fingertip may be starting a pinch, including when the fill tool is selected.
  if(e.pointerType!=='touch'){
    if(tool==='fill')return finishStroke();
    localInk.set(stroke.id,stroke);
    transmit(stroke);
    paint(stroke);
  }
};
canvas.onpointermove=e=>{
  if(!stroke||e.pointerId!==stroke.pointer||stroke.tool==='fill')return;
  const p=point(e),last=stroke.points.at(-1);
  if(Math.hypot(p.x-last.x,p.y-last.y)<2)return;
  if(!localInk.has(stroke.id)){localInk.set(stroke.id,stroke);paint(stroke);}
  const line=stroke;
  line.points.push(p);
  // Send ordinary pointer events immediately. Coalesce only sub-6ms bursts
  // from high-rate devices, without waiting for another display refresh.
  const wait=6-(performance.now()-(line.lastFlush??0));
  if(wait<=0){
    clearTimeout(line.timer);
    line.timer=0;
    line.lastFlush=performance.now();
    transmit(line);
  }else if(!line.timer){
    line.timer=setTimeout(()=>{
      line.timer=0;
      if(stroke!==line)return;
      line.lastFlush=performance.now();
      transmit(line);
    },wait);
  }
  paint(line,line.points.length-1);
};
function finishStroke(e){
  if(!stroke||(e&&e.pointerId!==stroke.pointer))return;
  clearTimeout(stroke.timer);
  const unpainted=!localInk.has(stroke.id);
  if(unpainted)localInk.set(stroke.id,stroke);
  stroke.finished=true;transmit(stroke);
  if(unpainted)paint(stroke);
  if(state.strokes.at(-1)?.id===stroke.id&&state.strokes.at(-1).points.length===stroke.points.length)localInk.delete(stroke.id);
  stroke=null;renderKey='';
}
canvas.onpointerup=finishStroke;
function cancelTouch(){if(!stroke)return;if(localInk.has(stroke.id))finishStroke();else stroke=null;}
canvas.onpointercancel=cancelTouch;
canvas.addEventListener('canvasgesturestart',cancelTouch);
const colors=['#ffffff','#c1c1c1','#ef130b','#ff7100','#ffe400','#00cc00','#00b2ff','#231fd3','#a300ba','#df69a7','#a0522d','#000000','#505050','#740b07','#c23800','#e8a200','#005510','#00569e','#0e0865','#550069','#873554','#63300d','#ffdab9','#b5e61d','#99d9ea','#b97a57'];
$('#game-toolbar .colors').innerHTML=['top','bottom'].map((r,i)=>`<div class="${r}">${colors.slice(i*13,i*13+13).map(c=>`<button class="color" aria-label="Color ${c}" data-color="${c}" style="background:${c}"></button>`).join('')}</div>`).join('');
function previewColors(){$('#color-preview-primary polygon').style.fill=color;$('#color-preview-secondary polygon').style.fill=secondary;$('.color-preview-mobile').style.background=color}
$$('[data-color]').forEach(el=>{el.onclick=()=>{color=el.dataset.color;previewColors();$('#game-toolbar .colors').classList.remove('open')};el.oncontextmenu=e=>{e.preventDefault();secondary=el.dataset.color;previewColors()}});previewColors();$('.color-preview').onclick=()=>{[color,secondary]=[secondary,color];previewColors()};$('.color-preview-mobile').onclick=()=>$('#game-toolbar .colors').classList.toggle('open');
$('#game-toolbar .sizes .container').innerHTML=[4,8,12,20,32,40].map(n=>`<button class="size" data-size="${n}" aria-label="Brush size ${n}"><span style="display:block;border-radius:50%;background:black;width:${n}px;height:${n}px;margin:auto"></span></button>`).join('');$('.size-preview').onclick=()=>$('.sizes .container').classList.toggle('open');$$('[data-size]').forEach(el=>el.onclick=()=>{size=+el.dataset.size;$('.sizes .container').classList.remove('open');$('.size-preview').title=`Brush size ${size}`;$('.size-preview .icon').style.backgroundSize=`${size}px`});
$('.toolbar-group-tools').innerHTML='<button class="tool selected" data-tool="pen" title="Brush (B)" aria-label="Brush"><img src="/img/pen.gif" alt=""></button><button class="tool" data-tool="fill" title="Fill (F)" aria-label="Fill"><img src="/img/fill.gif" alt=""></button>';
$('.toolbar-group-actions').innerHTML='<button class="tool" id="undo" title="Undo (U)" aria-label="Undo"><img src="/img/undo.gif" alt=""></button><button class="tool" id="clear" title="Clear canvas (C)" aria-label="Clear canvas"><img src="/img/clear.gif" alt=""></button>';
$$('[data-tool]').forEach(el=>el.onclick=()=>{tool=el.dataset.tool;$$('[data-tool]').forEach(b=>b.classList.toggle('selected',b===el))});
function editCanvas(type){
  if(awaitingSnapshot||state?.phase!=='drawing'||state.drawerId!==session?.playerId)return;
  cancelTouch();
  if(window.WebSocket&&stream instanceof WebSocket&&stream.readyState===WebSocket.OPEN){
    flushInk(true);
    stream.send(JSON.stringify({type}));
  }
  else drawingQueue=drawingQueue.then(()=>action(type));
}
$('#undo').onclick=()=>editCanvas('undo');
$('#clear').onclick=()=>editCanvas('clear');
async function vote(value){
  if(votePending||!state||state.phase!=='drawing'||Object.hasOwn(state.likes||{},session.playerId))return;
  votePending=true;
  $('#game-rate').style.display='none';
  try {await api('/api/action',{...session,type:'like',value});}
  catch {votePending=false;if(state)update(state);}
}
$('.like').onclick=()=>vote(1);
$('.dislike').onclick=()=>vote(-1);
function closeModal(){$('#modal').style.display='none'}
function modal(title,html){$('#modal').style.display='flex';$('#modal .modal-title .text').textContent=title;$('#modal .modal-content').innerHTML=html;$('#modal .close').onclick=closeModal}
$('#modal').onclick=e=>{if(e.target.id==='modal'||e.target.classList.contains('modal-wrapper'))closeModal()};
function playerModal(id){selectedPlayer=id;const p=state.players.find(p=>p.id===id);if(!p)return;const me=id===session.playerId,host=state.hostId===session.playerId;modal(p.name,`<div class="player-card">${avatarHTML(p.avatar)}<strong>${esc(p.name)}</strong></div><div class="modal-actions">${!me?`${host?'<button data-moderate="kick">Kick</button><button data-moderate="ban">Ban</button>':''}<button data-moderate="votekick">Votekick</button><button id="mute-player">${muted.has(id)?'Unmute':'Mute'}</button><button id="report-player">Report</button>`:''}<button id="invite-player">Click to copy Invite</button>${me?'<button id="leave-room">Leave room</button>':''}</div>`);$$('[data-moderate]').forEach(b=>b.onclick=()=>{action(b.dataset.moderate,{targetId:id});closeModal()});$('#invite-player').onclick=copyInvite;if(me)$('#leave-room').onclick=()=>leave();if(!me){$('#mute-player').onclick=()=>{muted.has(id)?muted.delete(id):muted.add(id);closeModal();update(state)};$('#report-player').onclick=()=>{modal('Report player',`<p>Please select the reasons for your report</p>${['Inappropriate Messages / Drawings','Spam','Botting / Cheating'].map(r=>`<label class="report-row">${r}<input type="checkbox" value="${r}"></label>`).join('')}<button id="submit-report">Report</button>`);$('#submit-report').onclick=()=>{const reason=$$('#modal input:checked').map(el=>el.value).join(', ');if(!reason){$('#submit-report').textContent='Choose a reason first';return}action('report',{targetId:id,reason}).then(result=>{if(result){closeModal();toast('Report recorded for this room.')}else $('#submit-report').textContent='Retry report'})}}}}
function savePrefs(){
  homeDirect.checked=prefs.direct;
  store.set('preferences',prefs);
  document.documentElement.dataset.theme=prefs.dark?'dark':'';
  $('#game').classList.toggle('mobile-input-top',prefs.chatPosition==='top');
}
function settingsModal(){
  const directOption=session.transport==='ws'&&supportsDirect?
    `<label>Direct drawing<input id="pref-direct" type="checkbox" ${prefs.direct?'checked':''}></label>
    <small>Direct previews can reveal your IP address to other players. The server delivers every stroke if a direct connection is unavailable.</small>`:'';
  modal('Settings',`<div class="settings-form"><h3>Volume <span id="volume-value">${prefs.volume}%</span></h3><input id="pref-volume" type="range" min="0" max="100" value="${prefs.volume}" aria-label="Volume">${directOption}<h3>Hotkeys <button id="reset-keys">Reset</button></h3>${Object.entries(prefs.keys).map(([k,v])=>`<label>${k[0].toUpperCase()+k.slice(1)}<input class="hotkey-input" data-key="${k}" value="${esc(v)}" maxlength="1" aria-label="${k} hotkey"></label>`).join('')}<h3>Miscellaneous</h3><label>Dark theme<input id="pref-dark" type="checkbox" ${prefs.dark?'checked':''}></label><label>Brush Pressure Sensitivity<select id="pref-pressure"><option value="false">Off</option><option value="true" ${prefs.pressure?'selected':''}>On</option></select></label><label>Mobile Chat Input Layout<select id="pref-chat"><option value="bottom">Bottom</option><option value="top" ${prefs.chatPosition==='top'?'selected':''}>Top</option></select></label><label>Mobile Chat Bubbles<select id="pref-bubbles">${['Enabled','Disabled while drawing','Disabled'].map((s,i)=>`<option value="${i}" ${prefs.bubbles===i?'selected':''}>${s}</option>`).join('')}</select></label><label>Mobile Keyboard (Experimental)<select id="pref-keyboard"><option value="false">Disabled</option><option value="true" ${prefs.keyboard?'selected':''}>Enabled</option></select></label><button id="leave-settings">Leave room</button></div>`);
const direct=$('#pref-direct');
if(direct)direct.onchange=async()=>{
  const current=session;
  direct.disabled=true;
  const saved=await action('direct',{enabled:direct.checked});
  if(current!==session)return;
  if(saved){
    prefs.direct=direct.checked;
    savePrefs();
  }else direct.checked=!!prefs.direct;
  direct.disabled=false;
};
$('#pref-volume').oninput=e=>{prefs.volume=+e.target.value;$('#volume-value').textContent=`${prefs.volume}%`;savePrefs()};$('#pref-dark').onchange=e=>{prefs.dark=e.target.checked;savePrefs()};$('#pref-pressure').onchange=e=>{prefs.pressure=e.target.value==='true';savePrefs()};$('#pref-chat').onchange=e=>{prefs.chatPosition=e.target.value;savePrefs()};$('#pref-bubbles').onchange=e=>{prefs.bubbles=+e.target.value;savePrefs()};$('#pref-keyboard').onchange=e=>{prefs.keyboard=e.target.value==='true';savePrefs();keyboard()};$$('[data-key]').forEach(el=>el.onchange=()=>{prefs.keys[el.dataset.key]=el.value.toLowerCase();savePrefs()});$('#reset-keys').onclick=()=>{prefs.keys={pen:'b',fill:'f',undo:'u',clear:'c'};savePrefs();settingsModal()};$('#leave-settings').onclick=()=>leave();}
$('#game-settings').onclick=settingsModal;$('#game-settings').setAttribute('role','button');$('#game-settings').tabIndex=0;$('#game-settings').setAttribute('aria-label','Settings');$('#game-settings').onkeydown=e=>{if(e.key==='Enter')settingsModal()};
function keyboard(){const el=$('#game-keyboard');el.style.display=prefs.keyboard&&session?'block':'none';$('.keys',el).innerHTML='qwertyuiopasdfghjklzxcvbnm'.split('').concat(['Space','⌫','Enter']).map(k=>`<button>${k}</button>`).join('');$$('button',el).forEach(b=>b.onclick=()=>{const input=$('#game-chat input');if(b.textContent==='Enter')input.form.requestSubmit();else if(b.textContent==='⌫')input.value=input.value.slice(0,-1);else input.value+=b.textContent==='Space'?' ':b.textContent;input.dispatchEvent(new Event('input'))})}
document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeModal();return}if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;const key=e.key.toLowerCase();if(key===prefs.keys.pen)$('[data-tool="pen"]').click();if(key===prefs.keys.fill)$('[data-tool="fill"]').click();if(key===prefs.keys.undo){e.preventDefault();$('#undo').click()}if(key===prefs.keys.clear)$('#clear').click()});
const voice=createRoomVoice((type,payload)=>api('/api/action',{...session,type,...payload}),preview.receive);
savePrefs();keyboard();redraw();
try{const saved=JSON.parse(sessionStorage.getItem('skribblSession'));if(saved&&new URLSearchParams(location.search).get('room')===saved.roomId){const response=await fetch(`/api/state?room=${saved.roomId}&player=${saved.playerId}&token=${saved.token}`);if(response.ok){session=saved;connect()}else sessionStorage.removeItem('skribblSession')}}catch{}
