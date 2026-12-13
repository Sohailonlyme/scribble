import {decodeInk} from './ink.js';

// Direct messages are disposable. Only the server can change the game canvas.
export function createInkPreview(canvas,paint){
  let layer,context,turnId,drawerId,expiry,refreshFrame;
  const confirmed=new Map();
  let pending=[];

  function clear(){
    clearTimeout(expiry);
    cancelAnimationFrame(refreshFrame);
    refreshFrame=0;
    pending=[];
    context?.clearRect(0,0,canvas.width,canvas.height);
    layer?.remove();
  }

  function reset(){
    clear();
    layer=context=null;
    confirmed.clear();
    turnId=drawerId=null;
  }

  function sync(room,snapshot){
    const active=room.phase==='drawing'?room.turnId:null;
    if(turnId!==active)reset();
    turnId=active;
    drawerId=room.drawerId;
    if(!active||!snapshot)return;
    clear();
    for(const line of room.strokes)confirmed.set(line.id,line.points.length);
  }

  function refresh(){
    cancelAnimationFrame(refreshFrame);
    refreshFrame=0;
    const now=performance.now();
    pending=pending.filter(part=>part.expires>now&&part.end>(confirmed.get(part.id)||0));
    if(!pending.length)return clear();
    context.clearRect(0,0,canvas.width,canvas.height);
    for(const part of pending)paint(part,0,context);
    clearTimeout(expiry);
    expiry=setTimeout(refresh,pending[0].expires-now);
  }

  function confirm(line){
    confirmed.set(line.id,line.points.length);
    // Paint incoming data immediately, but clean up a batch of acknowledgments
    // together if several arrive before the next display refresh.
    if(!refreshFrame&&pending.some(part=>part.id===line.id&&part.end<=line.points.length)){
      refreshFrame=requestAnimationFrame(refresh);
    }
  }

  function receive(from,data){
    if(!turnId||from!==drawerId||!(data instanceof ArrayBuffer)||data.byteLength>98||pending.length>=48)return;
    let part;
    try{part=decodeInk(new DataView(data));}catch{return;}
    // The preview reuses the frame's revision field for the endpoint count.
    const end=part.revision;
    if(part.turnId!==turnId||part.tool!=='brush'||part.width<1||part.width>64||
       end<part.points.length||end>20000||end<=(confirmed.get(part.id)||0)||
       part.points.some(p=>p.x>800||p.y>600))return;
    if(!layer){
      layer=document.createElement('canvas');
      layer.width=canvas.width;
      layer.height=canvas.height;
      layer.className='ink-preview';
      layer.setAttribute('aria-hidden','true');
      layer.style.cssText='position:absolute;inset:0;pointer-events:none';
      context=layer.getContext('2d');
    }
    if(!layer.isConnected)canvas.after(layer);
    pending.push({...part,end,expires:performance.now()+600});
    paint(part,0,context);
    if(pending.length===1)expiry=setTimeout(refresh,600);
  }
  return {sync,confirm,receive,reset};
}
