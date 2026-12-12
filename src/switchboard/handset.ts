import {digest,key,number,view} from "../playlist/sequence.js";
import {interpret,TICKS,type Event} from "../playlist/events.js";
import {uniqueEvidence,type Evidence,type Lineup} from "../playlist/intake.js";
import {Screening} from "../screen/availability.js";

type Scope={session:string;through:number;from:number;to:number;max:number};
type Proof={where:Evidence;value:string};
export type Reader=(origin:Evidence)=>Promise<Buffer|null>;
const byteLimit=2*1024*1024;
const itemLimit=4800;
const decoding=new TextDecoder("utf-8",{fatal:true});

function request(value:unknown):Scope{
 const raw=view(value,["session","through","from","to","max"]);
 const from=number(raw.from,0,TICKS-1,"screen checkout opening tick");
 return {session:key(raw.session),through:number(raw.through,0,4_000_000_000,"screen checkout observation time"),
  from,to:number(raw.to,from+1,TICKS,"screen checkout closing tick"),max:number(raw.max,1,byteLimit,"screen checkout evidence allowance")};
}

function plan(lineup:Pick<Lineup,"events">,scope:Scope){
 const screen=new Screening(lineup,scope.through).prepare(scope.session);
 if(!screen.available)return {ok:false as const,message:screen.reason};
 if(scope.to>screen.duration)return {ok:false as const,message:"requested cue interval exceeds the screening"};
 const windows=screen.fragments.filter(row=>row.start<scope.to && row.end>scope.from);
 if(windows.some(row=>row.state!=="ready")){
  return {ok:false as const,message:"some screening intervals are not ready",
   held:windows.filter(row=>row.state!=="ready").map(({start,end,why})=>({from:Math.max(start,scope.from),to:Math.min(end,scope.to),why}))};
 }
 const output=windows.map(({start,end,channels})=>({
  start:Math.max(start,scope.from),end:Math.min(end,scope.to),
  conditions:Object.entries(channels).map(([line,row])=>({line,cue:row.cue,version:row.version,hash:row.checksum,
   label:row.origin,language:row.language})),
 }));
 const proof=uniqueEvidence(lineup.events.filter(({event})=>event.session===scope.session && event.seen<=scope.through)
  .map(row=>row.evidence));
 return {ok:true as const,show:{session:scope.session,hall:screen.hall,title:screen.title,windows:output},proof};
}

function isExact(bytes:Buffer|null,origin:Evidence){
 return bytes!==null && bytes.length===origin.end-origin.start && digest(bytes)===origin.hash;
}
export async function formatHandset(lineup:Lineup,raw:unknown,reader:Reader){
 const scope=request(raw);
 const answered=plan(lineup,scope);
 if(!answered.ok)return {issued:false as const,...answered};
 const bytes=answered.proof.reduce((n,item)=>n+item.end-item.start,0);
 if(bytes>scope.max || answered.proof.length>itemLimit) return {issued:false as const,message:"screening proof exceeds its budget",bytes};
 const evidence:Proof[]=[];
 for(const where of answered.proof){
  const bytes=await reader(where);
  if(!bytes || !isExact(bytes,where))return {issued:false as const,message:"screening source has changed",where};
  evidence.push({where,value:bytes.toString("base64")});
 }
 const data={format:"CUE-HANDSET-1",scope,show:answered.show,evidence,bytes};
 const packet={...data,hash:digest(Buffer.from(JSON.stringify(data)))};
 replayHandset(packet);
 return {issued:true as const,packet};
}

function locator(value:unknown):Evidence{
 const raw=view(value,["channel","start","end","hash"]);
 const start=number(raw.start,0,18*1024*1024-1,"record first byte");
 const end=number(raw.end,start+1,Math.min(start+48*1024,18*1024*1024),"record last byte");
 if(typeof raw.hash!=="string" || !/^[a-f0-9]{64}$/.test(raw.hash)) throw new TypeError("physical material checksum has wrong form");
 return {channel:key(raw.channel),start,end,hash:raw.hash};
}
function parse(item:unknown,remainder:number){
 const row=view(item,["where","value"]);
 const where=locator(row.where);
 const len=where.end-where.start;
 if(len>remainder || typeof row.value!=="string" || row.value.length!==Math.ceil(len/3)*4){
  throw new RangeError("screening proof has incorrect physical length");
 }
 const bytes=Buffer.from(row.value,"base64");
 if(!isExact(bytes,where) || bytes.toString("base64")!==row.value) throw new TypeError("screening proof checksum mismatch");
 const event:Event=interpret(JSON.parse(decoding.decode(bytes)) as unknown);
 return {event,evidence:where,encoded:row.value};
}
export function replayHandset(raw:unknown){
 const input=view(raw,["format","scope","show","evidence","bytes","hash"]);
 if(input.format!=="CUE-HANDSET-1" || !Array.isArray(input.evidence) || !input.evidence.length || input.evidence.length>itemLimit){
  throw new TypeError("unsupported screening receipt");
 }
 const scope=request(input.scope);
 const claimed=number(input.bytes,1,scope.max,"receipt evidence bytes");
 const events:Lineup["events"]=[];
 const evidence:Proof[]=[];
 let size=0;
 for(const item of input.evidence){
  const proved=parse(item,claimed-size);
  if(proved.event.session!==scope.session || proved.event.seen>scope.through) {
   throw new RangeError("venue evidence is outside the target screening observation");
  }
  events.push({event:proved.event,evidence:proved.evidence});
  evidence.push({where:proved.evidence,value:proved.encoded});
  size+=proved.evidence.end-proved.evidence.start;
 }
 const result=plan({events},scope);
 if(!result.ok || size!==claimed || JSON.stringify(result.show)!==JSON.stringify(input.show) ||
    JSON.stringify(result.proof)!==JSON.stringify(evidence.map(row=>row.where))){
  throw new RangeError("screening details cannot be reproduced from included material");
 }
 const body={format:input.format,scope,show:result.show,evidence,bytes:size};
 if(input.hash!==digest(Buffer.from(JSON.stringify(body)))) throw new RangeError("screening receipt digest differs");
 return {scope,show:result.show,positions:result.proof,physical:size};
}

export async function duplicateCheck(raw:unknown,read:Reader){
 const saved=replayHandset(raw);
 const absent=[];
 for(const row of saved.positions){
  const bytes=await read(row);
  if(!isExact(bytes,row)) absent.push(row);
 }
 return {saved,missing:absent,available:absent.length===0};
}
