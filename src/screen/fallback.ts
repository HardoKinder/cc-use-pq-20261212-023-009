import {key,number,view} from "../playlist/sequence.js";
import {type Layer} from "../playlist/events.js";
import {uniqueEvidence,type Lineup,type Evidence} from "../playlist/intake.js";
import {Screening} from "./availability.js";

type Show=Extract<ReturnType<Screening["prepare"]>,{available:true}>;
type Request={session:string;reserve:string;from:number;to:number;hall:string};
function parse(value:unknown):Request {
 const input=view(value,["session","reserve","from","to","hall"]);
 const session=key(input.session),reserve=key(input.reserve);
 if(session===reserve)throw new RangeError("reserve program must be independent");
 const from=number(input.from,0,3_599_999,"fallback starts");
 return {session,reserve,from,to:number(input.to,from+1,3_600_000,"fallback ends"),hall:key(input.hall)};
}
function match(summary:Show,tick:number){return summary.fragments.find(item=>item.start<=tick&&tick<item.end);}
function required(item:Show,needed:Layer[]){return needed.every(line=>item.required.includes(line));}

export function fallbackPlan(lineup:Lineup,raw:unknown,through:number,budget:number) {
 const need=parse(raw);
 number(budget,1,2*1024*1024,"fallback witness allocation");
 const current=new Screening(lineup,through);
 const original=current.prepare(need.session);
 const backup=current.prepare(need.reserve);
 if(!original.available || need.to>original.duration || original.hall!==need.hall){
  return {known:false as const,reason:"original screening is unavailable in the requested hall"};
 }
 const reserve=backup.available && backup.hall===need.hall && backup.duration>=need.to &&
   required(backup,original.required) ? backup:null;
 const changes=new Set([need.from,need.to]);
 const include=(show:Show)=>{
  for(const row of show.fragments){
   if(need.from<row.start&&row.start<need.to)changes.add(row.start);
   if(need.from<row.end&&row.end<need.to)changes.add(row.end);
  }
 };
 include(original);
 if(reserve)include(reserve);
 const segments=[...changes].sort((a,b)=>a-b);
 const witness:Evidence[]=[];
 const plan:{start:number;end:number;use:string;cues:string[][];reason:string|null}[]=[];
 for(const [i,start] of segments.slice(0,-1).entries()){
  const first=match(original,start);
  const alternate=reserve?match(reserve,start):undefined;
  const selected=first?.state==="ready"?first:alternate?.state==="ready"?alternate:null;
  const use=selected===first && selected?"original":selected?"reserve":"held";
  if(selected)witness.push(...Object.values(selected.channels).flatMap(item=>item.proof));
  const previous=plan.at(-1);
  const reason=selected?null:(first?.why[0]??"no confirmed replacement window");
  const info=selected?Object.entries(selected.channels).map(([layer,row])=>[layer,row.cue,row.checksum]):[];
  if(previous && previous.use===use && previous.reason===reason && JSON.stringify(previous.cues)===JSON.stringify(info)) {
   previous.end=segments[i+1];
  }else plan.push({start,end:segments[i+1],use,cues:info,reason});
 }
 const proof=uniqueEvidence(witness);
 const physical=proof.reduce((n,row)=>n+row.end-row.start,0);
 if(physical>budget)return {known:true as const,dispatchable:false as const,reason:"full fallback evidence exceeds allowance",physical};
 return {known:true as const,dispatchable:plan.every(row=>row.use!=="held"),plan,through,physical,proof};
}
