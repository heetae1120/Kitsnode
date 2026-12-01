// Bounded JSON reader which rejects duplicate object names at every depth,
// including names written with escapes. JSON.parse alone silently keeps the last.
// This is a boundary parser, not an authorization or schema validator.
export async function readStrictRequestJson(request,limit=16384){
 const reader=request.body?.getReader();if(!reader)throw Error('missing_body');
 const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('body_too_large');chunks.push(value);}}
 finally{try{await reader.cancel()}catch{}reader.releaseLock()}
 const bytes=new Uint8Array(size);let pos=0;for(const chunk of chunks){bytes.set(chunk,pos);pos+=chunk.byteLength;}
 const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes),result=JSON.parse(raw);let index=0;
 const space=()=>{while(index<raw.length&&/[\t\n\r ]/.test(raw[index]))index++};
 const string=()=>{const start=index++;while(index<raw.length){const c=raw[index++];if(c==='\\'){index++;continue}if(c==='"')return JSON.parse(raw.slice(start,index));}throw Error('invalid_json')};
 const scan=depth=>{
  if(depth>40)throw Error('too_deep');space();const c=raw[index];
  if(c==='"'){string();return}
  if(c==='{'){
   index++;space();const names=new Set();if(raw[index]==='}'){index++;return}
   for(;;){space();if(raw[index]!=='"')throw Error('invalid_json');const name=string();if(names.has(name))throw Error('duplicate_name');names.add(name);space();if(raw[index++]!==':')throw Error('invalid_json');scan(depth+1);space();if(raw[index]==='}'){index++;return}if(raw[index++]!==',')throw Error('invalid_json');}
  }
  if(c==='['){index++;space();if(raw[index]===']'){index++;return}for(;;){scan(depth+1);space();if(raw[index]===']'){index++;return}if(raw[index++]!==',')throw Error('invalid_json');}}
  const start=index;while(index<raw.length&&!/[\t\n\r ,\]}]/.test(raw[index]))index++;if(index===start)throw Error('invalid_json');
 };
 scan(0);space();if(index!==raw.length)throw Error('invalid_json');return result;
}
