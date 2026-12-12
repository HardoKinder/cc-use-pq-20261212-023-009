import {key,number} from "../playlist/sequence.js";
import {type Layer,layers} from "../playlist/events.js";
import {uniqueEvidence,type Lineup} from "../playlist/intake.js";
import {Screening,type Segment} from "./availability.js";

type Window={start:number;end:number;state:Segment["state"];variant:string;proofBytes:number};
function summary(rows:Segment[],layer:Layer):Window[]{
 return rows.map(({start,end,channels,state})=>{
  const selected=channels[layer];
  return {start,end,state,variant:selected?[selected.cue,selected.version,selected.language,selected.checksum].join("|"):"",
   proofBytes:selected?.proof.reduce((n,row)=>n+row.end-row.start,0)??0};
 });
}
function difference(a:Window[],b:Window[]){
 const keys=[...new Set([...a.flatMap(row=>[row.start,row.end]),...b.flatMap(row=>[row.start,row.end])])].sort((a,b)=>a-b);
 let left=0,right=0;
 const results=[];
 for(const [i,start] of keys.slice(0,-1).entries()){
  while(a[left] && a[left].end<=start)left++;
  while(b[right] && b[right].end<=start)right++;
  const initial=a[left]?.start<=start?a[left]:null;
  const next=b[right]?.start<=start?b[right]:null;
  if(initial?.variant===next?.variant && initial?.state===next?.state && initial?.proofBytes===next?.proofBytes)continue;
  results.push({start,end:keys[i+1],before:initial?.variant??null,now:next?.variant??null,
   formerlyReady:initial?.state==="ready",nowReady:next?.state==="ready",bytes:next?.proofBytes??0});
 }
 return results;
}
export function compareSession(lineup:Lineup,id:string,first:number,last:number,limit:number){
 key(id);
 number(last,first,4_000_000_000,"later show observation");
 number(limit,1,450,"displayed cue changes");
 const initial=new Screening(lineup,first).prepare(id);
 const fresh=new Screening(lineup,last).prepare(id);
 if(!initial.available || !fresh.available){
  return {aligned:false as const,id,prior:initial.available?null:initial.reason,current:fresh.available?null:fresh.reason};
 }
 const compared=layers.map(layer=>{
  const rows=difference(summary(initial.fragments,layer),summary(fresh.fragments,layer));
  return {layer,changes:rows.slice(0,limit),more:Math.max(rows.length-limit,0)};
 });
 return {aligned:true as const,id,first,last,compared,oldHall:initial.hall,newHall:fresh.hall,
  oldDuration:initial.duration,newDuration:fresh.duration};
}

export function showBlocking(lineup:Lineup,id:string,at:number,cap:number){
 number(cap,1,380,"displayed blocking points");
 const view=new Screening(lineup,at).prepare(id);
 if(!view.available)return view;
 const held=view.fragments.filter(item=>item.state==="held");
 const reasons=new Map<string,{ticks:number;first:number;last:number;count:number}>();
 for(const span of held){
  for(const name of span.why){
   const entry=reasons.get(name)??{ticks:0,first:span.start,last:span.end,count:0};
   entry.ticks+=span.end-span.start;
   entry.first=Math.min(entry.first,span.start);
   entry.last=Math.max(entry.last,span.end);
   entry.count++;
   reasons.set(name,entry);
  }
 }
 const details=[...reasons.entries()].sort(([a,x],[b,y])=>y.ticks-x.ticks || a.localeCompare(b,"en")).map(([reason,item])=>({reason,...item}));
 const evidence=uniqueEvidence(view.problems.flatMap(item=>item.source));
 return {available:true as const,id,at,heldTicks:held.reduce((n,row)=>n+row.end-row.start,0),details:details.slice(0,cap),
  proof:evidence,physical:evidence.reduce((n,row)=>n+row.end-row.start,0)};
}
