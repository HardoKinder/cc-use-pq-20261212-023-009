import {open} from "node:fs/promises";
import {key,number,Sequence,view,digest,type Span} from "./sequence.js";
import {interpret,type Event} from "./events.js";

export type Evidence=Span & {channel:string};
export type Item={event:Event;evidence:Evidence};
export type Issue={channel:string;start:number;end:number;reason:string};
export type Lineup={sources:{channel:string;bytes:number;events:number}[];events:Item[];issues:Issue[]};
export type LocalCue={channel:string;path:string};
export type BytesCue={channel:string;bytes:Buffer};
const maxSource=18*1024*1024,totalSource=33*1024*1024;
const maxEvents=43_000;

function empty():Lineup { return {sources:[],events:[],issues:[]}; }
function sorted<T extends {channel:string}>(inputs:T[]){
 number(inputs.length,1,28,"cue channel count");
 const all=new Set<string>();
 for(const input of inputs){
  const channel=key(input.channel);
  if(all.has(channel)) throw new TypeError("cue channel label repeats");
  all.add(channel);
 }
 return [...inputs].sort((a,b)=>a.channel.localeCompare(b.channel,"en"));
}

function collect(target:Lineup,channel:string,bytes:Buffer,blocks:number){
 number(bytes.length,0,maxSource,"cue channel bytes");
 const before=target.events.length;
 const decoder=new Sequence(interpret,item=>{
  if(item.kind==="bad"){
   if(target.issues.length<5000) target.issues.push({channel,start:item.start,end:item.end,reason:item.reason});
   return;
  }
  if(target.events.length>=maxEvents) throw new RangeError("retained event allowance exhausted");
  target.events.push({event:item.value,evidence:{channel,...item.span}});
 });
 for(let at=0;at<bytes.length;at+=blocks) decoder.push(bytes.subarray(at,at+blocks));
 decoder.end();
 target.sources.push({channel,bytes:bytes.length,events:target.events.length-before});
}

export function collectLineup(inputs:BytesCue[],blocks:number){
 const target=empty();
 number(blocks,1,65536,"read block");
 const channels=sorted(inputs);
 number(channels.reduce((n,row)=>n+row.bytes.length,0),0,totalSource,"combined cue source bytes");
 for(const row of channels) collect(target,row.channel,row.bytes,blocks);
 return target;
}

export async function readLocal(path:string,cap:number){
 const file=await open(path,"r");
 try {
  const state=await file.stat();
  if(!state.isFile() || state.size>cap) throw new RangeError("file exceeds allowed offline bytes");
  const content=Buffer.alloc(state.size+1);
  let at=0;
  while(at<content.length){
   const {bytesRead}=await file.read(content,at,content.length-at,at);
   if(bytesRead===0) break;
   at+=bytesRead;
  }
  const current=await file.stat();
  if(at!==state.size || state.ctimeMs!==current.ctimeMs || state.mtimeMs!==current.mtimeMs) {
   throw new Error("local cue source changed during read");
  }
  return content.subarray(0,at);
 }finally{await file.close();}
}

export async function manifest(path:string){
 const text=new TextDecoder("utf-8",{fatal:true}).decode(await readLocal(path,50*1024));
 const raw:unknown=JSON.parse(text);
 if(!Array.isArray(raw)) throw new TypeError("cue manifest must be an array");
 return sorted(raw.map(item=>{
  const row=view(item,["channel","path"]);
  if(typeof row.path!=="string" || !row.path || row.path.includes("\0")) throw new TypeError("invalid cue location");
  return {channel:key(row.channel),path:row.path};
 }));
}
export async function readLineup(inputs:LocalCue[],blocks:number){
 number(blocks,1,65536,"read block");
 const target=empty();
 const paths=new Map<string,string>();
 let consumed=0;
 for(const row of sorted(inputs)){
  const bytes=await readLocal(row.path,maxSource);
  consumed+=bytes.length;
  number(consumed,0,totalSource,"combined cue source bytes");
  collect(target,row.channel,bytes,blocks);
  paths.set(row.channel,row.path);
 }
 const read=async (input:Evidence)=>{
  const path=paths.get(input.channel);
  const length=input.end-input.start;
  if(!path || !Number.isSafeInteger(input.start) || !Number.isSafeInteger(length) ||
       input.start<0 || length<1 || length>48*1024 || input.end>maxSource) return null;
  const handle=await open(path,"r");
  try {
   const bytes=Buffer.alloc(length);
   let at=0;
   while(at<length){
    const {bytesRead}=await handle.read(bytes,at,length-at,input.start+at);
    if(!bytesRead) return null;
    at+=bytesRead;
   }
   return digest(bytes)===input.hash ? bytes : null;
  }finally{await handle.close();}
 };
 return {target,read};
}

export function uniqueEvidence(inputs:Iterable<Evidence>){
 const states=new Map<string,Evidence>();
 for(const item of inputs) states.set([item.channel,item.start,item.end,item.hash].join(":"),item);
 return [...states.values()].sort((a,b)=>a.channel.localeCompare(b.channel,"en") ||
   a.start-b.start || a.end-b.end || a.hash.localeCompare(b.hash,"en"));
}
