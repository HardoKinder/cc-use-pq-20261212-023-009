import {key,number,view} from "../playlist/sequence.js";
import {line,layers,type Layer} from "../playlist/events.js";
import {uniqueEvidence,type Lineup,type Evidence} from "../playlist/intake.js";
import {Screening,type Segment} from "./availability.js";

type Change={session:string;from:number;to:number;lines:Layer[]};
type Difference={tick:number;until:number;previous:string|null;current:string|null;layer:Layer};
function profile(value:unknown):Change{
 const row=view(value,["session","from","to","lines"]);
 const from=number(row.from,0,3_599_999,"confirmed screening begins");
 const to=number(row.to,from+1,3_600_000,"confirmed screening ends");
 if(!Array.isArray(row.lines)||!row.lines.length||row.lines.length>3)throw new RangeError("change request must list affected screening lines");
 const enabled=row.lines.map(line);
 if(new Set(enabled).size!==enabled.length)throw new RangeError("change request line repeats");
 return {session:key(row.session),from,to,lines:layers.filter(value=>enabled.includes(value))};
}

function signature(part:Segment|undefined,layer:Layer){
 const cue=part?.channels[layer];
 return cue?[cue.cue,cue.version,cue.checksum,cue.language].join(":"):null;
}
function spans(prior:Segment[],now:Segment[],plan:Change){
 const boundaries=new Set([plan.from,plan.to]);
 for(const row of [...prior,...now]){
  if(plan.from<row.start && row.start<plan.to)boundaries.add(row.start);
  if(plan.from<row.end && row.end<plan.to)boundaries.add(row.end);
 }
 const list=[...boundaries].sort((a,b)=>a-b);
 let i=0,j=0;
 const output:Difference[]=[];
 const proof:Evidence[]=[];
 for(const [index,tick] of list.slice(0,-1).entries()){
  while(prior[i]&&prior[i].end<=tick)i++;
  while(now[j]&&now[j].end<=tick)j++;
  for(const layer of plan.lines){
   const previous=signature(prior[i],layer),current=signature(now[j],layer);
   if(previous===current)continue;
   output.push({tick,until:list[index+1],previous,current,layer});
   const previousProof=prior[i]?.channels[layer]?.proof??[];
   const nextProof=now[j]?.channels[layer]?.proof??[];
   proof.push(...previousProof,...nextProof);
  }
 }
 return {output,proof:uniqueEvidence(proof)};
}

export function observeChange(lineup:Lineup,raw:unknown,before:number,after:number,maximum:number){
 const requirement=profile(raw);
 number(before,0,4_000_000_000,"prior observation time");
 number(after,before,4_000_000_000,"new observation time");
 number(maximum,1,2*1024*1024,"change control evidence allowance");
 const early=new Screening(lineup,before).prepare(requirement.session);
 const late=new Screening(lineup,after).prepare(requirement.session);
 if(!early.available || !late.available){
  return {observed:false as const,reason:"separate screening contracts must both exist"};
 }
 if(early.duration<requirement.to || late.duration<requirement.to){
  return {observed:false as const,reason:"screening interval needs a new appointment"};
 }
 const found=spans(early.fragments,late.fragments,requirement);
 const cost=found.proof.reduce((n,row)=>n+row.end-row.start,0);
 if(cost>maximum)return {observed:false as const,reason:"complete changes exceed the evidence allowance",cost};
 return {observed:true as const,requirement,before,after,changed:found.output,
  physical:cost,proof:found.proof,priorHall:early.hall,currentHall:late.hall};
}
