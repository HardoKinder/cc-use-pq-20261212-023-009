import {key,number,view} from "../playlist/sequence.js";
import {uniqueEvidence,type Lineup,type Evidence} from "../playlist/intake.js";
import {Screening} from "../screen/availability.js";
import {TICKS} from "../playlist/events.js";

type Break={name:string;from:number;to:number};
function windows(raw:unknown){
 if(!Array.isArray(raw)||!raw.length||raw.length>120)throw new RangeError("intermission request limit exceeded");
 const keys=new Set<string>();
 return raw.map(value=>{
  const row=view(value,["name","from","to"]);
  const name=key(row.name);
  if(keys.has(name))throw new RangeError("intermission identifier repeats");
  keys.add(name);
  const from=number(row.from,0,TICKS-1,"first intermission cue");
  return {name,from,to:number(row.to,from+1,TICKS,"last intermission cue")};
 }).sort((a,b)=>a.from-b.from || a.to-b.to || a.name.localeCompare(b.name,"en"));
}

export function reserveBreaks(lineup:Lineup,id:string,cutoff:number,value:unknown,cap:number){
 const allowance=number(cap,1,2*1024*1024,"intermission review capacity");
 const plan=new Screening(lineup,cutoff).prepare(id);
 if(!plan.available)return plan;
 const approved:Break[]=[];
 const held=[];
 const applied=new Map<string,Evidence>();
 let used=0;
 for(const row of windows(value)){
  if(row.to>plan.duration){held.push({window:row,reason:"intermission extends outside the real program"});continue;}
  if(approved.some(next=>next.from<row.to && next.to>row.from)){
   held.push({window:row,reason:"overlaps an intermission already in the run sheet"});continue;
  }
  const crossing=plan.fragments.filter(part=>part.start<row.to && part.end>row.from);
  if(crossing.some(part=>part.state!=="held")){
   held.push({window:row,reason:"intermission would interrupt an approved screening segment"});continue;
  }
  const evidence=uniqueEvidence(crossing.flatMap(part=>Object.values(part.channels).flatMap(line=>line.proof)));
  const additions=evidence.filter(item=>!applied.has([item.channel,item.start,item.end,item.hash].join(":")));
  const count=additions.reduce((sum,item)=>sum+item.end-item.start,0);
  if(used+count>allowance){
   held.push({window:row,reason:"confirmation evidence exceeds intermission allowance"});continue;
  }
  for(const item of additions)applied.set([item.channel,item.start,item.end,item.hash].join(":"),item);
  used+=count;
  approved.push(row);
 }
 return {available:true as const,id,cutoff,approved,held,physical:used,source:uniqueEvidence(applied.values())};
}
