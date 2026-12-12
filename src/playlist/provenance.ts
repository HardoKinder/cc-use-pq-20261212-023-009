import {key,number,digest} from "./sequence.js";
import {uniqueEvidence,type Lineup,type Evidence} from "./intake.js";
import type {Reader} from "../switchboard/handset.js";

function keyOf(item:Evidence){return [item.channel,item.start,item.end,item.hash].join(":");}
export function channelInventory(lineup:Lineup,channel:string,cap:number){
 key(channel);
 number(cap,1,480,"channel detail count");
 const origin=lineup.sources.find(row=>row.channel===channel);
 if(!origin)return {known:false as const,reason:"cue channel is missing"};
 const events=lineup.events.filter(item=>item.evidence.channel===channel);
 const names=new Map<string,{count:number;proof:Evidence[];times:Set<number>}>();
 for(const item of events){
  const current=names.get(item.event.session)??{count:0,proof:[],times:new Set()};
  current.count++;
  current.proof.push(item.evidence);
  current.times.add(item.event.seen);
  names.set(item.event.session,current);
 }
 const rows=[...names].sort(([a],[b])=>a.localeCompare(b,"en")).map(([session,data])=>{
  const proof=uniqueEvidence(data.proof);
  return {session,events:data.count,min:Math.min(...data.times),max:Math.max(...data.times),
   physical:proof.reduce((n,row)=>n+row.end-row.start,0)};
 });
 const issues=lineup.issues.filter(row=>row.channel===channel);
 return {known:true as const,origin,shows:rows.slice(0,cap),held:issues.slice(0,cap),
  more:Math.max(0,rows.length-cap),issues:issues.length};
}
export async function analyzeCueReferences(lineup:Lineup,session:string,through:number,maximum:number,read:Reader){
 key(session);
 number(through,0,4_000_000_000,"reference observation time");
 number(maximum,1,2*1024*1024,"maximum reference evidence examined");
 const rows=lineup.events.filter(item=>item.event.session===session && item.event.seen<=through);
 const ranges=uniqueEvidence(rows.map(row=>row.evidence));
 let used=0;
 const rejected=[];
 const accepted=new Set<string>();
 for(const point of ranges){
  const len=point.end-point.start;
  if(used+len>maximum){rejected.push({point,reason:"remaining reference allowance too small"});continue;}
  used+=len;
  const bytes=await read(point);
  if(!bytes || bytes.length!==len || digest(bytes)!==point.hash){
   rejected.push({point,reason:"measured source range could not be read"});
  }else accepted.add(keyOf(point));
 }
 const recovered=rows.filter(row=>accepted.has(keyOf(row.evidence))).map(row=>({event:row.event.id,channel:row.evidence.channel,
  start:row.evidence.start,end:row.evidence.end}));
 return {session,through,used,actual:recovered.length,missing:rejected.length,recovered,rejected};
}
