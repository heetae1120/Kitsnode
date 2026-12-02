import {lstat,readdir,readFile,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const sha=data=>createHash('sha256').update(data).digest('hex');
export function validateReleasePath(value){
 if(typeof value!=='string'||value.length>240||!value||value.includes('\\')||value.startsWith('/')||value.split('/').some(part=>
 !part||part==='.'||part==='..'||/[<>:"|?*\u0000-\u001f]/.test(part)||/[. ]$/.test(part)||
 /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw Error('invalid_release_path');return value;
}
export async function regularSource(filename){
 let item=path.resolve(filename);while(true){const stat=await lstat(item);if(stat.isSymbolicLink())throw Error('linked_release_source');
  if(path.resolve(await realpath(item)).toLowerCase()!==item.toLowerCase())throw Error('reparse_release_source');
  const parent=path.dirname(item);if(parent===item)break;item=parent;}
 const stat=await lstat(filename);if(!stat.isFile())throw Error('nonregular_release_source');return stat;
}
export async function inventory(directory){
 const files=[],seen=new Set();
 async function visit(current,prefix=''){
  for(const entry of await readdir(current,{withFileTypes:true})){
   const relative=validateReleasePath(prefix+entry.name),key=relative.toLowerCase();if(seen.has(key))throw Error('duplicate_release_path');seen.add(key);
   const absolute=path.join(current,entry.name),stat=await lstat(absolute);
   if(stat.isSymbolicLink()||path.resolve(await realpath(absolute)).toLowerCase()!==path.resolve(absolute).toLowerCase())throw Error('linked_release_source');
   if(stat.isDirectory())await visit(absolute,relative+'/');
   else{await regularSource(absolute);const bytes=await readFile(absolute);files.push({path:relative,bytes:bytes.length,sha256:sha(bytes)});}
  }
 }
 await visit(directory);return files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
}
/** UTF-8 JSON of ordinal path-sorted [{path,bytes,sha256}], property order as shown, no newline. */
export function inventoryDigest(files){return sha(JSON.stringify(files));}
export const launchPaths=Object.freeze({node:'runtime/node/node.exe',powershell:'runtime/powershell/pwsh.exe',desktop:'desktop/KitsnodeAdmin.exe',server:'app/keyword-api/admin-server.mjs'});
export async function writeWindowsReleaseManifest(directory,metadata={}){
 const files=(await inventory(directory)).filter(item=>item.path!=='release-manifest.json');
 const manifest={...metadata,schemaVersion:1,platform:'win32-x64',launchPaths,files,aggregateSha256:inventoryDigest(files)};
 await writeFile(path.join(directory,'release-manifest.json'),JSON.stringify(manifest,null,2)+'\n');return manifest;
}
export async function verifyWindowsRelease(directory,{expectedSha256}={}){
 const filename=path.join(directory,'release-manifest.json');const info=await regularSource(filename);if(info.size>8388608)throw Error('invalid_release_manifest');
 const manifest=JSON.parse(await readFile(filename,'utf8'));
 if(manifest?.schemaVersion!==1||manifest.platform!=='win32-x64'||!Array.isArray(manifest.files)||!manifest.files.length||
  !/^[a-f0-9]{64}$/.test(manifest.aggregateSha256)||JSON.stringify(manifest.launchPaths)!==JSON.stringify(launchPaths)||
  (expectedSha256!==undefined&&(!/^[a-f0-9]{64}$/.test(expectedSha256)||expectedSha256!==manifest.aggregateSha256)))throw Error('invalid_release_manifest');
 const actual=(await inventory(directory)).filter(item=>item.path!=='release-manifest.json');
 if(JSON.stringify(actual)!==JSON.stringify(manifest.files)||inventoryDigest(actual)!==manifest.aggregateSha256)throw Error('release_integrity_failed');
 for(const relative of Object.values(launchPaths))if(!actual.some(item=>item.path===relative&&item.bytes>0))throw Error('missing_release_entrypoint');
 return manifest;
}
