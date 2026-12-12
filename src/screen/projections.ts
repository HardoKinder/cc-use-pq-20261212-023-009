import {key,number,view} from "../playlist/sequence.js";
import {layers,type Layer} from "../playlist/events.js";
import {uniqueEvidence,type Lineup,type Evidence} from "../playlist/intake.js";
import {Screening,type Segment} from "./availability.js";

type Program=Extract<ReturnType<Screening["prepare"]>,{available:true}>;
type Time={from:number;to:number;id:string};
type Selection={from:number;to:number;duration:number;present:Layer[];missing:Layer[];reasons:string[];
 cueRefs:{layer:Layer;name:string;language:string;source:string;version:number}[];evidence:Evidence[]};
type Observation={from:number;to:number;result:Selection[];ready:number;held:number;cost:number};

function selection(program:Program,start:number,end:number){
 const next:Selection[]=[];
 for(const row of program.fragments.filter(row=>row.start<end&&row.end>start)){
  const from=Math.max(start,row.start),to=Math.min(end,row.end);
  const present=layers.filter(name=>row.channels[name]!==undefined);
  const missing=program.required.filter(name=>row.channels[name]===undefined);
  const evidence=uniqueEvidence(present.flatMap(layer=>row.channels[layer]!.proof));
  const point={from,to,duration:to-from,present,missing,reasons:row.why,
   cueRefs:present.map(layer=>{
    const item=row.channels[layer]!;
    return {layer,name:item.cue,language:item.language,source:item.origin,version:item.version};
   }),evidence};
  const previous=next.at(-1);
  if(previous && JSON.stringify([previous.cueRefs,previous.missing,previous.reasons])===
      JSON.stringify([point.cueRefs,point.missing,point.reasons])) {
   previous.to=to;
   previous.duration=to-previous.from;
   previous.evidence=uniqueEvidence([...previous.evidence,...evidence]);
  }else next.push(point);
 }
 return next;
}

export function windowReport(lineup:Lineup,session:string,through:number,from:number,until:number){
 const result=new Screening(lineup,through).prepare(session);
 if(!result.available)return result;
 number(from,0,result.duration-1,"window start");
 number(until,from+1,result.duration,"window end");
 const items=selection(result,from,until);
 const ready=items.filter(row=>row.missing.length===0).reduce((n,row)=>n+row.duration,0);
 const proof=uniqueEvidence(items.flatMap(row=>row.evidence));
 return {available:true as const,session,from,until,ready,held:until-from-ready,items,proofBytes:proof.reduce((n,row)=>n+row.end-row.start,0)};
}

function grid(raw:unknown,available:number){
 if(!Array.isArray(raw)||raw.length===0||raw.length>140)throw new RangeError("clip report requires bounded requests");
 const known=new Set<string>();
 return raw.map(value=>{
  const entry=view(value,["from","to","id"]);
  const id=key(entry.id);
  if(known.has(id))throw new RangeError("archive clip has duplicate code");
  known.add(id);
  const from=number(entry.from,0,available-1,"clip opening");
  return {from,to:number(entry.to,from+1,available,"clip closing"),id};
 });
}
function observation(program:Program,clip:Time):Observation{
 const items=selection(program,clip.from,clip.to);
 const ready=items.filter(row=>!row.missing.length).reduce((sum,row)=>sum+row.duration,0);
 const points=uniqueEvidence(items.flatMap(row=>row.evidence));
 const cost=points.reduce((n,row)=>n+row.end-row.start,0);
 return {from:clip.from,to:clip.to,result:items,ready,held:clip.to-clip.from-ready,cost};
}
function evidenceKey(row:Evidence){return [row.channel,row.start,row.end,row.hash].join(":");}
export function clipReview(lineup:Lineup,session:string,cutoff:number,requests:unknown,budget:number){
 const maximum=number(budget,1,4*1024*1024,"review worksheet evidence allowance");
 const schedule=new Screening(lineup,cutoff).prepare(session);
 if(!schedule.available)return schedule;
 const chosen=grid(requests,schedule.duration);
 const accepted=[];
 const unavailable=[];
 const selected=new Map<string,Evidence>();
 let total=0;
 for(const clip of chosen){
  const data=observation(schedule,clip);
  const points=uniqueEvidence(data.result.flatMap(item=>item.evidence)).filter(row=>!selected.has(evidenceKey(row)));
  const add=points.reduce((n,row)=>n+row.end-row.start,0);
  if(add+total>maximum){
   unavailable.push({id:clip.id,from:clip.from,to:clip.to,reason:"review worksheet lacks complete evidence capacity",cost:add});
   continue;
  }
  for(const row of points)selected.set(evidenceKey(row),row);
  total+=add;
  accepted.push({id:clip.id,...data,additional:add});
 }
 return {available:true as const,session,cutoff,total,accepted,unavailable,evidence:uniqueEvidence(selected.values())};
}

export function coverageByLanguage(lineup:Lineup,session:string,cutoff:number,layer:Layer){
 const current=new Screening(lineup,cutoff).prepare(session);
 if(!current.available)return current;
 const count=new Map<string,{during:number;ready:number;parts:number;proof:Evidence[]}>();
 const unavailable:Segment[]=[];
 for(const row of current.fragments){
  const interest=row.channels[layer];
  if(!interest){unavailable.push(row);continue;}
  const tuple=count.get(interest.language)??{during:0,ready:0,parts:0,proof:[]};
  const duration=row.end-row.start;
  tuple.during+=duration;
  if(row.state==="ready")tuple.ready+=duration;
  tuple.parts++;
  tuple.proof.push(...interest.proof);
  count.set(interest.language,tuple);
 }
 const languages=[...count.entries()].sort(([a],[b])=>a.localeCompare(b,"en")).map(([name,record])=>{
  const files=uniqueEvidence(record.proof);
  return {name,ticks:record.during,ready:record.ready,parts:record.parts,sourceBytes:files.reduce((n,row)=>n+row.end-row.start,0)};
 });
 return {available:true as const,session,cutoff,layer,languages,lost:unavailable.reduce((n,row)=>n+row.end-row.start,0)};
}
