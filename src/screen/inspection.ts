import {key,number} from "../playlist/sequence.js";
import {type Layer,layers} from "../playlist/events.js";
import type {Evidence,Lineup} from "../playlist/intake.js";
import {uniqueEvidence} from "../playlist/intake.js";
import {Screening,type Segment} from "./availability.js";

function ordering(result:Extract<ReturnType<Screening["prepare"]>,{available:true}>){
 const total=result.fragments.reduce((n,row)=>n+Number(row.state==="ready")*(row.end-row.start),0);
 const first=result.fragments.find(row=>row.state==="held");
 return {session:result.session,hall:result.hall,title:result.title,duration:result.duration,
  readyTicks:total,firstHold:first?.start??null,heldTicks:result.duration-total};
}
export function reviewAll(lineup:Lineup,cutoff:number,cap:number){
 number(cap,1,400,"screening list capacity");
 const screen=new Screening(lineup,cutoff);
 const review=[];
 const unclear=[];
 for(const id of screen.names()){
  const row=screen.prepare(id);
  if(row.available) review.push(ordering(row));
  else unclear.push({session:id,reason:row.reason});
 }
 review.sort((a,b)=>a.hall.localeCompare(b.hall,"en") || a.session.localeCompare(b.session,"en"));
 return {cutoff,screenings:review.slice(0,cap),held:unclear.slice(0,cap),notices:lineup.issues.length,
  moreScreenings:Math.max(0,review.length-cap),moreHeld:Math.max(0,unclear.length-cap)};
}

function identity(segment:Segment){
 return JSON.stringify([segment.state,segment.why,layers.map(layer=>{
  const item=segment.channels[layer];
  return item?[item.cue,item.version,item.checksum]:null;
 })]);
}
function createWindow(parts:Segment[],start:number,end:number){
 return parts.filter(row=>row.start<end && row.end>start).map(row=>({...row,start:Math.max(row.start,start),end:Math.min(row.end,end)}));
}
export function focus(lineup:Lineup,id:string,through:number,start:number,end:number){
 const active=new Screening(lineup,through).prepare(id);
 if(!active.available)return active;
 number(start,0,active.duration-1,"inspection window opening");
 number(end,start+1,active.duration,"inspection window closing");
 const points=createWindow(active.fragments,start,end);
 const rows:{start:number;end:number;state:Segment["state"];why:string[];values:string;evidence:Evidence[]}[]=[];
 for(const item of points){
  const values=identity(item);
  const evidence=uniqueEvidence(Object.values(item.channels).flatMap(row=>row.proof));
  const previous=rows.at(-1);
  if(previous && values===previous.values){
   previous.end=item.end;
   previous.evidence=uniqueEvidence([...previous.evidence,...evidence]);
  }else rows.push({start:item.start,end:item.end,state:item.state,why:item.why,values,evidence});
 }
 return {available:true as const,session:id,through,start,end,rows,problems:active.problems};
}

export function missingFeed(lineup:Lineup,target:string,through:number,session:string){
 key(target);
 const current=new Screening(lineup,through).prepare(session);
 if(!current.available)return current;
 const replacement=new Screening({events:lineup.events.filter(row=>row.evidence.channel!==target)},through).prepare(session);
 if(!replacement.available){
  return {available:false as const,session,target,reason:replacement.reason,prior:ordering(current)};
 }
 const previous=ordering(current),actual=ordering(replacement);
 const nearby=uniqueEvidence(current.proof.filter(row=>row.channel===target));
 return {available:true as const,target,session,previous,actual,lost:previous.readyTicks-actual.readyTicks,
  lostBytes:nearby.reduce((sum,row)=>sum+row.end-row.start,0),nearby};
}

export function sourceForLayer(lineup:Lineup,id:string,layer:Layer,through:number,cap:number){
 number(cap,1,450,"displayed cue range count");
 const current=new Screening(lineup,through).prepare(id);
 if(!current.available)return current;
 const ranges=current.fragments.flatMap(row=>{
  const item=row.channels[layer];
  return item?[{start:row.start,end:row.end,id:item.cue,version:item.version,origin:item.origin,proof:item.proof}]:[];
 });
 const proof=uniqueEvidence(ranges.flatMap(row=>row.proof));
 return {available:true as const,id,layer,through,ranges:ranges.slice(0,cap),sourceBytes:proof.reduce((n,row)=>n+row.end-row.start,0),
  remaining:Math.max(0,ranges.length-cap),warnings:current.problems.filter(row=>row.layer===layer)};
}
