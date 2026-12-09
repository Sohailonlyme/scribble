// Ordered WebSocket frames continue the last brush stroke. Its first frame
// carries the id and style in JSON. Canvas coordinates fit in 16 bits.
export function encodeInk(offset,points,revision=0){
  const buffer=new ArrayBuffer(6+points.length*4);
  const view=new DataView(buffer);
  view.setUint32(0,revision);
  view.setUint16(4,offset);
  points.forEach(({x,y},i)=>{
    view.setUint16(6+i*4,x);
    view.setUint16(8+i*4,y);
  });
  return buffer;
}
export function decodeInk(view){
  if(view.byteLength<10||view.byteLength>8006||(view.byteLength-6)%4!==0)throw Error('Invalid ink frame');
  const points=[];
  for(let i=6;i<view.byteLength;i+=4)points.push({x:view.getUint16(i),y:view.getUint16(i+2)});
  return {revision:view.getUint32(0),offset:view.getUint16(4),points};
}
