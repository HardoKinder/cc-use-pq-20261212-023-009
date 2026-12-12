import {collectLineup,type BytesCue,type Lineup} from "./intake.js";
import {key,number} from "./sequence.js";
import {Screening} from "../screen/availability.js";

export function partitions(values:BytesCue[],chunks:number[]){
 number(chunks.length,1,16,"allowed benchmark comparison length");
 const sizes=[...new Set(chunks)];
 const baseline=collectLineup(values,sizes[0]);
 const reference=JSON.stringify(baseline);
 const entries=sizes.map(size=>{
  const result=collectLineup(values,size);
  return {size,equivalent:reference===JSON.stringify(result),events:result.events.length,issues:result.issues.length};
 });
 return {entries,equivalent:entries.every(row=>row.equivalent),bytes:baseline.sources.reduce((n,row)=>n+row.bytes,0)};
}
function sortResults(actual:Lineup,through:number){
 const component=new Screening(actual,through);
 const states=new Map<string,{hall:string;available:boolean;screen:number;confirmed:number;changes:number}>();
 for(const id of component.names()){
  const candidate=component.prepare(id);
  if(candidate.available){
   states.set(id,{hall:candidate.hall,available:true,screen:candidate.duration,
    confirmed:candidate.fragments.filter(row=>row.state==="ready").reduce((sum,row)=>sum+row.end-row.start,0),
    changes:candidate.problems.length});
  }else states.set(id,{hall:"",available:false,screen:0,confirmed:0,changes:candidate.problems.length});
 }
 return states;
}
export function compareInputs(a:BytesCue[],b:BytesCue[],through:number,allowance:number){
 number(through,0,4_000_000_000,"screen comparison observation");
 number(allowance,1,55*1024*1024,"comparison total source capacity");
 const total=[...a,...b].reduce((sum,row)=>sum+row.bytes.length,0);
 if(total>allowance)throw new RangeError("cue comparison exceeds combined physical capacity");
 const before=collectLineup(a,1);
 const after=collectLineup(b,65536);
 const past=sortResults(before,through);
 const next=sortResults(after,through);
 const changed=[];
 for(const id of [...new Set([...past.keys(),...next.keys()])].sort()){
  const first=past.get(id)??null,last=next.get(id)??null;
  if(JSON.stringify(first)!==JSON.stringify(last))changed.push({session:id,previous:first,current:last});
 }
 return {through,total,changed,pastIssues:before.issues,currentIssues:after.issues};
}

export function probeReplacement(existing:BytesCue[],replacement:BytesCue,through:number,limit:number){
 key(replacement.channel);
 const list=existing.map(row=>row.channel===replacement.channel?replacement:row);
 if(!existing.some(row=>row.channel===replacement.channel)) {
  return {authorized:false as const,why:"candidate does not replace a known channel"};
 }
 const proposed=collectLineup(list,4096);
 const specific=proposed.issues.filter(row=>row.channel===replacement.channel);
 if(specific.length)return {authorized:false as const,why:"replacement has incomplete or unsuitable entries",specific};
 const delta=compareInputs(existing,list,through,limit);
 return {authorized:true as const,changed:delta.changed,priorIssues:delta.pastIssues.length,freshIssues:delta.currentIssues.length};
}
