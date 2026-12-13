// Both versions use a 4-byte revision and a 2-byte offset. In v2, offset
// zero introduces a stroke with two 128-bit ids, RGB, tool and brush width.
const HEADER=6;
const START_HEADER=50;

function writeId(view,position,id){
  for(let i=0;i<4;i++){
    view.setUint32(position+i*4,parseInt(id.slice(i*8,i*8+8),16));
  }
}
function readId(view,position){
  let id='';
  for(let i=0;i<4;i++)id+=view.getUint32(position+i*4).toString(16).padStart(8,'0');
  return id;
}
function frame(header,revision,offset,points){
  const view=new DataView(new ArrayBuffer(header+points.length*4));
  view.setUint32(0,revision);
  view.setUint16(4,offset);
  points.forEach(({x,y},i)=>{
    view.setUint16(header+i*4,x);
    view.setUint16(header+i*4+2,y);
  });
  return view;
}
export function encodeInk(offset,points,revision=0){
  return frame(HEADER,revision,offset,points).buffer;
}
export function encodeInkStart(turnId,stroke,revision=0){
  const view=frame(START_HEADER,revision,0,stroke.points);
  writeId(view,6,turnId);
  writeId(view,22,stroke.id);
  view.setUint32(38,parseInt(stroke.color.slice(1),16));
  view.setUint8(38,stroke.tool==='fill'?1:0);
  view.setFloat64(42,stroke.width);
  return view.buffer;
}
export function decodeInk(view){
  if(view.byteLength<HEADER)throw Error('Invalid ink header');
  const offset=view.getUint16(4);
  const header=offset?HEADER:START_HEADER;
  const bytes=view.byteLength-header;
  if(bytes<4||bytes>8000||bytes%4!==0)throw Error('Invalid ink frame');
  const points=[];
  for(let i=header;i<view.byteLength;i+=4)points.push({x:view.getUint16(i),y:view.getUint16(i+2)});
  const part={revision:view.getUint32(0),offset,points};
  if(offset)return part;
  const width=view.getFloat64(42);
  if(view.getUint8(38)>1||!Number.isFinite(width))throw Error('Invalid ink style');
  return {...part,turnId:readId(view,6),id:readId(view,22),width,
    color:'#'+(view.getUint32(38)&0xffffff).toString(16).padStart(6,'0'),
    tool:view.getUint8(38)?'fill':'brush'};
}
