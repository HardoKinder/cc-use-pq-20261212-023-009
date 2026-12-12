import {key,number} from "../playlist/sequence.js";
import {layers,type Layer,type Session,type Cue,type Confirmation,type Blackout} from "../playlist/events.js";
import {uniqueEvidence,type Evidence,type Lineup} from "../playlist/intake.js";

type Observed<T>={record:T;proof:Evidence[]};
type Confirmed={cue:Cue;proof:Evidence[]};
type Problem={id:string;layer:Layer|null;message:string;source:Evidence[]};
type Profile={schedules:Observed<Session>[];cues:Observed<Cue>[];confirmations:Observed<Confirmation>[];blackouts:Observed<Blackout>[]};
type Entry={cue:string;version:number;origin:string;language:string;checksum:string;proof:Evidence[]};
export type Segment={start:number;end:number;state:"ready"|"held";channels:Partial<Record<Layer,Entry>>;why:string[]};
type Known={available:true;duration:number;hall:string;session:string;title:string;through:number;
 supportsAssist:boolean;fragments:Segment[];required:Layer[];problems:Problem[];proof:Evidence[]};
type Missing={available:false;session:string;reason:string;problems:Problem[]};

function slots():Profile{return {schedules:[],cues:[],confirmations:[],blackouts:[]};}
function order<T extends {id:string;revision:number}>(all:Observed<T>[]){
 const byName=new Map<string,Observed<T>[]>();
 for(const row of all){
  const list=byName.get(row.record.id)??[];
  list.push(row);
  byName.set(row.record.id,list);
 }
 return byName;
}
function distinct<T>(all:Observed<T>[]) {
 const map=new Map<string,Observed<T>>();
 for(const item of all){
  const key=JSON.stringify(item.record);
  const existing=map.get(key)??{record:item.record,proof:[]};
  existing.proof.push(...item.proof);
  map.set(key,existing);
 }
 return [...map.values()].map(row=>({...row,proof:uniqueEvidence(row.proof)}));
}
function newest<T extends {id:string;revision:number}>(all:Observed<T>[],issues:Problem[],layer:Layer|null){
 const selected=[];
 for(const [id,options] of order(all)){
  const latest=options.reduce((value,row)=>Math.max(value,row.record.revision),0);
  const alternatives=distinct(options.filter(row=>row.record.revision===latest));
  if(alternatives.length===1) selected.push(alternatives[0]);
  else issues.push({id,layer,message:"records disagree at the same cue revision",
   source:uniqueEvidence(alternatives.flatMap(row=>row.proof))});
 }
 return selected;
}

function admissions(inbox:Profile, profile:Session, issues:Problem[]){
 const confirmations=newest(inbox.confirmations,issues,null);
 const gates=new Map<string,Observed<Confirmation>[]>();
 for(const row of confirmations){
  const id=row.record.layer+":"+row.record.cue+":"+row.record.version;
  const previous=gates.get(id)??[];
  previous.push(row);
  gates.set(id,previous);
 }
 const choices=newest(inbox.cues,issues,null);
 const result:Confirmed[]=[];
 for(const item of choices){
  const cue=item.record;
  if(cue.offset+cue.length>profile.duration){
   issues.push({id:cue.id,layer:cue.layer,message:"cue extends outside its screening contract",source:item.proof});
   continue;
  }
  const approvals=(gates.get(cue.layer+":"+cue.cue+":"+cue.revision)??[]).filter(row=>row.record.seen>=cue.seen);
  const stamp=approvals.reduce((n,x)=>Math.max(n,x.record.seen),0);
  const latest=approvals.filter(row=>row.record.seen===stamp);
  if(!latest.length || latest.some(row=>row.record.mode!=="approve")){
   issues.push({id:cue.id,layer:cue.layer,message:latest.length?"cue approval has been withdrawn":"cue still waits for independent line approval",
    source:uniqueEvidence([...item.proof,...latest.flatMap(row=>row.proof)])});
   continue;
  }
  result.push({cue,proof:uniqueEvidence([...item.proof,...latest.flatMap(row=>row.proof)])});
 }
 return result;
}

function hardStops(inbox:Profile,contract:Session,issues:Problem[]){
 return newest(inbox.blackouts,issues,null).filter(row=>{
  if(row.record.offset+row.record.length<=contract.duration) return true;
  issues.push({id:row.record.id,layer:row.record.layer,message:"line blackout is outside the scheduled screening",
   source:row.proof});
  return false;
 });
}

type Delta={added:Confirmed[];removed:Confirmed[];held:Blackout[];unheld:Blackout[]};
function ranges(duration:number,cues:Confirmed[],blackouts:Observed<Blackout>[],required:Layer[]){
 const points=new Map<number,Delta>();
 const add=(time:number)=>{
  const found=points.get(time)??{added:[],removed:[],held:[],unheld:[]};
  points.set(time,found);
  return found;
 };
 add(0);add(duration);
 for(const item of cues){
  add(item.cue.offset).added.push(item);
  add(item.cue.offset+item.cue.length).removed.push(item);
 }
 for(const {record} of blackouts){
  add(record.offset).held.push(record);
  add(record.offset+record.length).unheld.push(record);
 }
 const active=new Map(layers.map(layer=>[layer,new Set<Confirmed>()]));
 const stopped=new Map(layers.map(layer=>[layer,new Set<Blackout>()]));
 const anchors=[...points.keys()].sort((a,b)=>a-b);
 const next:Segment[]=[];
 for(const [i,point] of anchors.slice(0,-1).entries()){
  const delta=points.get(point)!;
  for(const row of delta.removed) active.get(row.cue.layer)!.delete(row);
  for(const row of delta.unheld) stopped.get(row.layer)!.delete(row);
  for(const row of delta.added) active.get(row.cue.layer)!.add(row);
  for(const row of delta.held) stopped.get(row.layer)!.add(row);
  const channels:Segment["channels"]={};
  const why=[];
  for(const layer of layers) {
   const options=active.get(layer)!;
   if(stopped.get(layer)!.size>0){
    if(required.includes(layer)) why.push(layer+" has a verified blackout");
    continue;
   }
   if(options.size!==1){
    if(required.includes(layer)) why.push(options.size ? layer+" has overlapping approved cues" : layer+" lacks a valid cue");
    continue;
   }
   const [entry]=options;
   const cue=entry.cue;
   channels[layer]={cue:cue.cue,version:cue.revision,origin:cue.origin,language:cue.language,checksum:cue.digest,proof:entry.proof};
  }
  next.push({start:point,end:anchors[i+1],state:why.length?"held":"ready",channels,why});
 }
 return next;
}

export class Screening {
 private readonly bySession=new Map<string,Profile>();
 readonly through:number;
 constructor(lineup:Pick<Lineup,"events">,through:number){
  this.through=number(through,0,4_000_000_000,"screening observation time");
  for(const {event:record,evidence} of lineup.events){
   if(record.seen>through) continue;
   const item=this.bySession.get(record.session)??slots();
   const proof=[evidence];
   switch(record.type){
    case "session": item.schedules.push({record,proof});break;
    case "cue": item.cues.push({record,proof});break;
    case "confirm": item.confirmations.push({record,proof});break;
    case "blackout": item.blackouts.push({record,proof});break;
   }
   this.bySession.set(record.session,item);
  }
 }

 names(){return [...this.bySession.keys()].sort((a,b)=>a.localeCompare(b,"en"));}
 prepare(id:string):Known|Missing {
  const input=this.bySession.get(key(id))??slots();
  const problems:Problem[]=[];
  const choices=newest(input.schedules,problems,null);
  if(choices.length!==1) return {available:false,session:id,reason:"screening schedule could not be established",problems};
  const [entry]=choices;
  const contract=entry.record;
  const required:Layer[]=contract.assisted ? ["picture","sound","assist"]:["picture","sound"];
  const eligible=admissions(input,contract,problems);
  const blocking=hardStops(input,contract,problems);
  const fragments=ranges(contract.duration,eligible,blocking,required);
  const proof=uniqueEvidence([...entry.proof,...eligible.flatMap(row=>row.proof),...blocking.flatMap(row=>row.proof),
    ...problems.flatMap(row=>row.source)]);
  return {available:true,duration:contract.duration,hall:contract.hall,session:id,title:contract.title,through:this.through,
    supportsAssist:contract.assisted,fragments,required,problems,proof};
 }
}
