import {key,number,view} from "../playlist/sequence.js";
import {uniqueEvidence,type Lineup,type Evidence} from "../playlist/intake.js";
import {Screening} from "../screen/availability.js";

type Program={slot:string;session:string;hall:string;from:number;to:number;firstTick:number;lastTick:number};
type Manifest=Extract<ReturnType<Screening["prepare"]>,{available:true}>;
type Discussed={status:"eligible";duration:number;proof:Evidence[];title:string}
 | {status:"held";reason:string;slots:{start:number;end:number;why:string[]}[]};

function parse(value:unknown):Program[]{
 if(!Array.isArray(value)||!value.length||value.length>160)throw new RangeError("runbook must name a bounded list of halls");
 const seen=new Set<string>();
 return value.map(item=>{
  const r=view(item,["slot","session","hall","from","to","firstTick","lastTick"]);
  const slot=key(r.slot);
  if(seen.has(slot))throw new RangeError("runbook slot identifier repeats");
  seen.add(slot);
  const from=number(r.from,0,3_999_999_999,"runbook opening minute");
  const to=number(r.to,from+1,4_000_000_000,"runbook closing minute");
  const firstTick=number(r.firstTick,0,3_599_999,"clip start");
  const lastTick=number(r.lastTick,firstTick+1,3_600_000,"clip end");
  return {slot,session:key(r.session),hall:key(r.hall),from,to,firstTick,lastTick};
 }).sort((a,b)=>a.from-b.from || a.hall.localeCompare(b.hall,"en") || a.slot.localeCompare(b.slot,"en"));
}

function validate(show:Manifest,item:Program):Discussed{
 if(show.hall!==item.hall || show.duration<item.lastTick){
  return {status:"held",reason:"actual program differs from slot venue or duration",slots:[]};
 }
 if(item.lastTick-item.firstTick>item.to-item.from){
  return {status:"held",reason:"slot would overrun the scheduled changeover time",slots:[]};
 }
 const parts=show.fragments.filter(record=>item.firstTick<record.end && item.lastTick>record.start);
 const held=parts.filter(row=>row.state==="held");
 if(held.length){
  return {status:"held",reason:"some material does not have all required lines",
   slots:held.map(row=>({start:Math.max(row.start,item.firstTick),end:Math.min(row.end,item.lastTick),why:row.why}))};
 }
 const proof=uniqueEvidence(parts.flatMap(row=>Object.values(row.channels).flatMap(item=>item.proof)));
 return {status:"eligible",title:show.title,duration:item.lastTick-item.firstTick,proof};
}

export function makeRunbook(lineup:Lineup,spec:unknown,through:number,limit:number){
 number(limit,1,6*1024*1024,"production runbook size");
 const queue=parse(spec);
 const venue=new Screening(lineup,through);
 const preparation=new Map<string,ReturnType<Screening["prepare"]>>();
 const rooms=new Map<string,number>();
 const proof=new Map<string,Evidence>();
 const ready=[];
 const held=[];
 let used=0;
 for(const row of queue){
  const known=preparation.get(row.session)??venue.prepare(row.session);
  preparation.set(row.session,known);
  if(!known.available){held.push({slot:row.slot,reason:known.reason,intervals:[],show:row.session});continue;}
  if((rooms.get(row.hall)??0)>row.from){
   held.push({slot:row.slot,reason:"room is still in use",intervals:[],show:row.session});continue;
  }
  const checked=validate(known,row);
  if(checked.status==="held"){
   held.push({slot:row.slot,reason:checked.reason,intervals:checked.slots,show:row.session});
   continue;
  }
  const additions=checked.proof.filter(row=>!proof.has(origin(row)));
  const extra=additions.reduce((sum,row)=>sum+row.end-row.start,0);
  if(used+extra>limit){held.push({slot:row.slot,reason:"cue evidence capacity is exhausted",intervals:[],show:row.session});continue;}
  for(const item of additions)proof.set(origin(item),item);
  used+=extra;
  rooms.set(row.hall,row.to);
  ready.push({slot:row.slot,hall:row.hall,session:row.session,title:checked.title,duration:checked.duration,
   from:row.from,to:row.to,material:extra});
 }
 return {through,limit,used,ready,held,source:uniqueEvidence(proof.values())};
}
function origin(row:Evidence){return [row.channel,row.start,row.end,row.hash].join(":");}
