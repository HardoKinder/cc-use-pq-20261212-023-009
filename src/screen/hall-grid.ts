import {key,number,view} from "../playlist/sequence.js";
import {Screening} from "./availability.js";
import {uniqueEvidence,type Lineup,type Evidence} from "../playlist/intake.js";

type ShowSpec={session:string;hall:string;from:number;until:number;turnaround:number};
type Show={schedule:ShowSpec;ready:boolean;reason:string|null;confidence:number;proof:Evidence[]};
function slots(raw:unknown):ShowSpec[]{
 if(!Array.isArray(raw) || !raw.length || raw.length>150) throw new RangeError("grid requires a usable set of screenings");
 const held=new Set<string>();
 return raw.map(value=>{
  const row=view(value,["session","hall","from","until","turnaround"]);
  const session=key(row.session),hall=key(row.hall);
  if(held.has(session)) throw new RangeError("screening appears more than once in venue grid");
  held.add(session);
  const from=number(row.from,0,4_000_000_000-1,"venue slot begins");
  const until=number(row.until,from+1,4_000_000_000,"venue slot ends");
  const turnaround=number(row.turnaround,0,1_000_000,"gap between screenings");
  return {session,hall,from,until,turnaround};
 });
}
function report(views:Screening,schedule:ShowSpec):Show{
 const result=views.prepare(schedule.session);
 if(!result.available) return {schedule,ready:false,reason:result.reason,confidence:0,proof:[]};
 const verified=result.fragments.filter(row=>row.state==="ready").reduce((n,row)=>n+row.end-row.start,0);
 if(result.hall!==schedule.hall){
  return {schedule,ready:false,reason:"screening was confirmed for a different hall",confidence:verified,proof:result.proof};
 }
 if(result.duration>schedule.until-schedule.from || verified!==result.duration){
  return {schedule,ready:false,reason:"schedule lacks an approved complete program for the hall",confidence:verified,proof:result.proof};
 }
 return {schedule,ready:true,reason:null,confidence:verified,proof:result.proof};
}
export function venueGrid(lineup:Lineup,raw:unknown,through:number,max:number){
 const capacity=number(max,1,8*1024*1024,"hall evidence capacity");
 const asks=slots(raw);
 const preview=new Screening(lineup,through);
 const backlog=asks.map(value=>report(preview,value)).sort((a,b)=>a.schedule.from-b.schedule.from ||
  a.schedule.hall.localeCompare(b.schedule.hall,"en") || a.schedule.session.localeCompare(b.schedule.session,"en"));
 const ending=new Map<string,number>();
 const used=new Map<string,Evidence>();
 let physical=0;
 const accepted=[];
 const held=[];
 for(const show of backlog){
  const {schedule}=show;
  if(!show.ready){held.push({schedule,reason:show.reason,readyTicks:show.confidence});continue;}
  if((ending.get(schedule.hall)??0)>schedule.from){
   held.push({schedule,reason:"another screening uses this hall or its turnover gap",readyTicks:show.confidence});
   continue;
  }
  const extra=show.proof.filter(row=>!used.has([row.channel,row.start,row.end,row.hash].join(":")));
  const local=extra.reduce((n,row)=>n+row.end-row.start,0);
  if(physical+local>capacity){
   held.push({schedule,reason:"screening evidence exceeds venue bill capacity",readyTicks:show.confidence});
   continue;
  }
  accepted.push({schedule,ticks:show.confidence,evidence:extra.length,addBytes:local});
  for(const row of extra)used.set([row.channel,row.start,row.end,row.hash].join(":"),row);
  physical+=local;
  ending.set(schedule.hall,schedule.until+schedule.turnaround);
 }
 return {through,capacity,physical,accepted,held,ranges:uniqueEvidence(used.values())};
}

export function compareGrid(lineup:Lineup,input:unknown,before:number,after:number,budget:number){
 number(after,before,4_000_000_000,"grid comparison cutoff");
 const old=venueGrid(lineup,input,before,budget);
 const fresh=venueGrid(lineup,input,after,budget);
 const previous=new Map(old.accepted.map(line=>[line.schedule.session,line]));
 const current=new Map(fresh.accepted.map(line=>[line.schedule.session,line]));
 const changes=[];
 for(const session of [...new Set([...previous.keys(),...current.keys()])].sort()){
  const a=previous.get(session),b=current.get(session);
  if(a?.ticks===b?.ticks && a?.addBytes===b?.addBytes)continue;
  changes.push({session,prior:a?.ticks??null,now:b?.ticks??null,before:a?.addBytes??null,after:b?.addBytes??null,
   issue:fresh.held.find(row=>row.schedule.session===session)?.reason??null});
 }
 return {before,after,changes,physical:old.physical,newPhysical:fresh.physical};
}
