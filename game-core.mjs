import {wordsForLanguage} from './dictionaries.mjs';
const near=(a,b)=>{if(Math.abs(a.length-b.length)>1)return false;let i=0,j=0,n=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;}else{if(++n>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}}return n+(a.length-i)+(b.length-j)===1;};
const defaults={slots:12,drawtime:80,rounds:3,mode:0,wordcount:3,hints:2,customwords:'',customOnly:false,language:0};
const id=()=>crypto.randomUUID().replaceAll('-','');

export function createGameEngine({rooms,broadcast=()=>{},revealSeconds=5,report=async()=>{}}){
 const message=(r,text,kind='system',playerId=null,details={})=>{r.messages.push({id:id(),text,kind,playerId,...details});r.messages=r.messages.slice(-100);};
 function mask(r){
   const elapsed=r.settings.drawtime-r.timeLeft;
   const hints=Math.min(r.settings.hints,Math.floor(elapsed/(r.settings.drawtime/(r.settings.hints+1))));
   return r.word.split('').map((c,i)=>/[\s-]/.test(c)?c:i<hints&&Number(r.settings.mode)!==1?c:'_').join('');
 }
 function visibleTo(m,p){
   return (!m.recipient||m.recipient===p.id)&&(!m.audience||m.audience.includes(p.id));
 }
 function clientMessage({audience,privateTurn,...item}){return item;}
 function view(r,p){return {id:r.id,revision:r.revision||0,private:r.private,hostId:r.hostId,players:[...r.players.values()].map(({token,streams,lastSeen,votes,identity,lastChat,speakingAt,...x})=>({...x,speaking:!!x.voice&&Date.now()-(speakingAt||0)<3500})),settings:p.id===r.hostId?r.settings:{...r.settings,customwords:''},phase:r.phase,reason:r.reason,drawerId:r.drawerId,round:r.round,timeLeft:r.timeLeft,word:r.phase==='reveal'||r.phase==='results'||r.drawerId===p.id?r.word:'',mask:mask(r),turnId:r.turnId,choices:r.phase==='choosing'&&p.id===r.drawerId?r.choices:[],strokes:r.strokes,messages:r.messages.filter(m=>visibleTo(m,p)).map(clientMessage),likes:r.likes,signals:(r.signals||[]).filter(s=>s.to===p.id&&s.at>Date.now()-30000).map(({to,at,...s})=>s)};}
 function reveal(r,reason='Time is up!'){r.reason=reason;r.phase='reveal';r.timeLeft=revealSeconds;message(r,`The word was '${r.word}'`,'answer');}
 function advancePhase(r){
   if(r.phase==='choosing')return choose(r,r.choices[0]);
   if(r.phase==='drawing')return reveal(r);
   if(r.phase==='reveal')return next(r);
   if(r.phase!=='results')return;
   Object.assign(r,{phase:'lobby',drawerId:null,round:1,timeLeft:0,turnId:null,
     word:'',choices:[],strokes:[],pointCount:0,likes:{},reason:''});
   for(const player of r.players.values()){
     Object.assign(player,{score:0,gain:0,guessed:false});
   }
   message(r,'Back in the lobby. Waiting for the host to start.');
 }
 function next(r){const ids=[...r.players.keys()];if(!ids.length)return;let idx=r.vacatedSeat??(ids.indexOf(r.drawerId)+1);delete r.vacatedSeat;if(idx>=ids.length){idx=0;r.round++;}if(r.round>r.settings.rounds){r.phase='results';r.round=r.settings.rounds;r.timeLeft=4;message(r,'Game finished!');return;}r.drawerId=ids[idx];r.phase='choosing';r.turnId=id();r.pointCount=0;r.timeLeft=15;r.word='';r.strokes=[];r.likes={};r.reason='';for(const p of r.players.values()){p.guessed=false;p.gain=0;}const words=wordsForLanguage(r.settings.language);const custom=r.settings.customwords.split(',').map(s=>s.trim()).filter(s=>s.length&&s.length<=32);let pool=r.settings.customOnly?custom:[...words,...custom];if(!pool.length)pool=words;pool=[...pool].sort(()=>Math.random()-.5);r.choices=pool.slice(0,r.settings.wordcount).map(w=>Number(r.settings.mode)===2?w+' '+pool[Math.floor(Math.random()*pool.length)]:w);}
 function choose(r,word){r.word=word;r.phase='drawing';r.timeLeft=r.settings.drawtime;message(r,`${r.players.get(r.drawerId)?.name} is drawing now!`,'drawing');}
 function everyoneGuessed(r){
   return r.players.size>1&&[...r.players.values()].every(x=>x.id===r.drawerId||x.guessed);
 }
 function remove(r,p){
   for(const stream of p.streams){stream.write('event: removed\ndata: {}\n\n');stream.end();}
   const seat=[...r.players.keys()].indexOf(p.id);
   const active=['choosing','drawing','reveal'].includes(r.phase);
   if(active&&p.id===r.drawerId)r.vacatedSeat=seat;
   else if(active&&seat<r.vacatedSeat)r.vacatedSeat--;
   r.players.delete(p.id);
   r.signals=(r.signals||[]).filter(s=>s.to!==p.id&&s.from!==p.id);
   message(r,`${p.name} left.`,'leave');
   if(r.hostId===p.id)r.hostId=r.players.keys().next().value;
   if(!r.players.size){rooms.delete(r.id);return;}
   if(r.drawerId===p.id&&r.phase==='choosing')next(r);
   else if(r.drawerId===p.id&&r.phase==='drawing')reveal(r,'The drawer left!');
   else if(r.phase==='drawing'&&everyoneGuessed(r))reveal(r,'Everyone guessed the word!');
   broadcast(r);
 }


function draw(r,p,s){
  if(p.id!==r.drawerId||r.phase!=='drawing')throw Error('Not your turn');
  if(!s||!Array.isArray(s.points)||!s.points.length||s.points.length>2000||!s.points.every(q=>Number.isFinite(q.x)&&Number.isFinite(q.y)&&q.x>=0&&q.x<=800&&q.y>=0&&q.y<=600)||!/^#[0-9a-f]{6}$/i.test(s.color))throw Error('Invalid stroke');
  r.pointCount??=r.strokes.reduce((sum,line)=>sum+line.points.length,0);
  const strokeId=typeof s.id==='string'?s.id.slice(0,100):id();
  let line=r.strokes.at(-1);
  if(!line||line.id!==strokeId||line.tool==='fill'||s.tool==='fill'){
    if(s.offset!==undefined&&s.offset!==0)throw Error('Invalid stroke offset');
    if(r.strokes.length>=5000)throw Error('Drawing limit reached');
    line={id:strokeId,points:[],color:s.color,width:Math.max(1,Math.min(64,Number(s.width)||8)),tool:s.tool==='fill'?'fill':'brush'};

  }
  const offset=line.points.length;
  const start=s.offset===undefined?offset:s.offset;
  if(!Number.isInteger(start)||start<0||start>offset)throw Error('Invalid stroke offset');
  const points=s.points.slice(offset-start).map(({x,y})=>({x,y}));
  if(offset+points.length>20000)throw Error('Stroke limit reached');
  if(r.pointCount+points.length>60000)throw Error('Drawing limit reached');
  if(!offset)r.strokes.push(line);
  r.pointCount+=points.length;
  line.points.push(...points);
  return {...line,offset,points};
}

function editCanvas(r,p,type){
  if(p.id!==r.drawerId||r.phase!=='drawing')throw Error('Not your turn');
  if(type==='undo'){
    const removed=r.strokes.pop();
    if(removed&&r.pointCount!=null)r.pointCount-=removed.points.length;
  }else{
    r.strokes=[];
    r.pointCount=0;
  }
}

async function applyAction(r,p,b){
 const host=p.id===r.hostId,drawer=p.id===r.drawerId;switch(b.type){case 'speaking':if(!p.voice)throw Error('Enable voice first');p.speakingAt=b.active?Date.now():0;break;
 case 'voice':p.voice=!!b.enabled;p.speakingAt=0;if(!p.voice)r.signals=(r.signals||[]).filter(s=>s.from!==p.id&&s.to!==p.id);break;
 case 'direct':
   if(!r.private)throw Error('Direct drawing requires a private room');
   p.direct=!!b.enabled;
   if(!p.direct)r.signals=(r.signals||[]).filter(s=>!s.previewTurn||(s.from!==p.id&&s.to!==p.id));
   break;
 case 'signal':{
   const target=r.players.get(b.targetId);
   if(!target||target===p)throw Error('Invalid peer');
   const signal={id:id(),from:p.id,to:target.id,at:Date.now()};
   if(b.previewTurn){
     if(!r.private||!p.direct||!target.direct||b.previewTurn!==r.turnId||
        !['choosing','drawing'].includes(r.phase)||![p.id,target.id].includes(r.drawerId)){
       throw Error('Direct drawing unavailable');
     }
     signal.previewTurn=r.turnId;
   }else if(!p.voice||!target.voice)throw Error('Both peers must enable voice');
   if(b.description){if(!['offer','answer'].includes(b.description.type)||typeof b.description.sdp!=='string'||b.description.sdp.length>30000)throw Error('Invalid session description');signal.description={type:b.description.type,sdp:b.description.sdp};}if(b.candidate){const c=b.candidate;if(typeof c.candidate!=='string'||c.candidate.length>2000)throw Error('Invalid candidate');signal.candidate={candidate:c.candidate,sdpMid:typeof c.sdpMid==='string'?c.sdpMid.slice(0,100):null,sdpMLineIndex:Number.isInteger(c.sdpMLineIndex)?c.sdpMLineIndex:null,usernameFragment:typeof c.usernameFragment==='string'?c.usernameFragment.slice(0,100):undefined};}if(!signal.description&&!signal.candidate)throw Error('Empty signal');r.signals=(r.signals||[]).filter(s=>s.at>Date.now()-30000).slice(-199);r.signals.push(signal);}break;
 case 'settings':if(!host||r.phase!=='lobby')throw Error('Only the host can change lobby settings');{const s=b.settings||{};for(const [key,min,max] of [['slots',2,20],['drawtime',15,240],['rounds',2,10],['mode',0,2],['wordcount',1,5],['hints',0,5],['language',0,27]])if(key in s)r.settings[key]=Math.max(min,Math.min(max,Math.floor(Number(s[key])||min)));if('customwords'in s)r.settings.customwords=String(s.customwords).slice(0,20000);if('customOnly'in s)r.settings.customOnly=!!s.customOnly;}break;
 case 'start':if(!host||r.phase!=='lobby')throw Error('Cannot start');if(r.settings.customOnly&&r.settings.customwords.split(',').filter(x=>x.trim().length&&x.trim().length<=32).length<10)throw Error('Enter at least 10 custom words');for(const x of r.players.values())x.score=0;r.round=1;r.drawerId=null;next(r);break;
 case 'choose':if(!drawer||r.phase!=='choosing'||!r.choices.includes(b.word))throw Error('Invalid word');choose(r,b.word);break;
 case 'draw':return draw(r,p,b.stroke);
 case 'undo':case 'clear':editCanvas(r,p,b.type);break;
 case 'chat':{
   const text=String(b.text||'').trim().slice(0,100);
   if(!text)break;
   if(b.chatPhase&&(b.chatPhase!==r.phase||b.turnId!==r.turnId))break;
   // Allow a burst of guesses, then pace sustained senders independently.
   const now=Date.now();
   const nextChat=Math.max(now,p.lastChat||0);
   if(nextChat-now>=2000)throw Object.assign(Error('Chat queue busy'),{status:429});
   p.lastChat=nextChat+125;
   const drawing=r.phase==='drawing';
   const restricted=(r.phase==='choosing'&&drawer)||(drawing&&(drawer||p.guessed));
   if(b.privateTurn&&(!restricted||b.privateTurn!==r.turnId))throw Error('That private turn has ended');
   if(restricted){
     const audience=[...r.players.values()].filter(x=>x.id===r.drawerId||x.guessed).map(x=>x.id);
     message(r,`${p.name}: ${text}`,'chat',p.id,{author:p.name,restricted:true,privateTurn:r.turnId,audience});
   }else if(drawing&&text.toLowerCase()===r.word.toLowerCase()){
     p.guessed=true;
     for(const m of r.messages){
       if(m.audience&&m.privateTurn===r.turnId)m.audience.push(p.id);
     }
     const points=Math.round(100+400*r.timeLeft/r.settings.drawtime);
     p.score+=points;
     p.gain=points;
     const d=r.players.get(r.drawerId);
     if(d){d.score+=100;d.gain=(d.gain||0)+100;}
     message(r,`${p.name} guessed the word!`,'correct',p.id);
     if(everyoneGuessed(r))reveal(r,'Everyone guessed the word!');
   }else{
     message(r,`${p.name}: ${text}`,'chat',p.id,{author:p.name});
     if(drawing&&near(text.toLowerCase(),r.word.toLowerCase()))message(r,`${text} is close!`,'close',p.id,{recipient:p.id});
   }
 }break;
 case 'kick':case 'ban':case 'votekick':{const t=r.players.get(b.targetId);if(!t||t.id===p.id)throw Error('Invalid player');if(b.type==='votekick'){t.votes.add(p.id);if(t.votes.size<Math.max(2,Math.ceil((r.players.size-1)/2)))break;}else if(!host)throw Error('Host only');if(b.type==='ban')r.banned.add(t.identity);remove(r,t);}break;
 case 'report':if(!r.players.has(b.targetId))throw Error('Invalid player');await report({at:new Date().toISOString(),room:r.id,reporter:p.id,target:b.targetId,reason:String(b.reason||'').slice(0,500)});break;
 case 'like':if(drawer||r.phase!=='drawing')throw Error('Cannot rate now');if(b.value!==1&&b.value!==-1)throw Error('Invalid rating');if(Object.hasOwn(r.likes,p.id))throw Error('You already rated this drawing');r.likes[p.id]=b.value;message(r,`${p.name} ${b.value===1?'liked':'disliked'} the drawing!`,'rating',p.id,{value:b.value});break;
 case 'leave':remove(r,p);return;default:throw Error('Unknown action');}
}
async function action(r,p,b){const actionId=typeof b.actionId==='string'?b.actionId.slice(0,100):null;if(actionId&&(r.actions||[]).some(a=>a.id===actionId&&a.playerId===p.id))return;const result=await applyAction(r,p,b);if(actionId){r.actions=(r.actions||[]).filter(a=>a.at>Date.now()-60000).slice(-199);r.actions.push({id:actionId,playerId:p.id,at:Date.now()});}return result;}
return {advancePhase,mask,visibleTo,clientMessage,draw,editCanvas,view,next,choose,reveal,remove,message,action};
}
export {defaults,id};
