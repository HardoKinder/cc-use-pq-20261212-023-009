import {digest,key,number,view} from "../playlist/sequence.js";
import {TICKS} from "../playlist/events.js";
import {uniqueEvidence,type Evidence,type Lineup} from "../playlist/intake.js";
import {formatHandset,replayHandset,type Reader} from "./handset.js";

type Order={desk:string;session:string;from:number;to:number;allowance:number};
type Wrapper=Extract<Awaited<ReturnType<typeof formatHandset>>,{issued:true}>["packet"];
const batchLimit=8*1024*1024;

function requests(raw:unknown):Order[]{
 if(!Array.isArray(raw)||!raw.length||raw.length>40) throw new RangeError("unsupported venue checkout request count");
 const gone=new Set<string>();
 return raw.map(cell=>{
  const row=view(cell,["desk","session","from","to","allowance"]);
  const desk=key(row.desk),session=key(row.session);
  const from=number(row.from,0,TICKS-1,"first requested screening tick");
  const to=number(row.to,from+1,TICKS,"last requested screening tick");
  const index=[desk,session,from,to].join(":");
  if(gone.has(index))throw new RangeError("venue request repeats");
  gone.add(index);
  return {desk,session,from,to,allowance:number(row.allowance,1,2*1024*1024,"desk proof capacity")};
 });
}

export async function sendToVenues(lineup:Lineup,raw:unknown,through:number,budget:number,read:Reader){
 number(through,0,4_000_000_000,"venue manifest observation time");
 number(budget,1,batchLimit,"combined screening dispatch capacity");
 const orders=requests(raw);
 const accepted:{desk:string;packet:Wrapper}[]=[];
 const held:{request:Order;reason:string}[]=[];
 let actual=0;
 for(const order of orders){
  const max=Math.min(order.allowance,budget-actual);
  if(max===0){held.push({request:order,reason:"screening material budget is exhausted"});continue;}
  const event=await formatHandset(lineup,{session:order.session,through,from:order.from,to:order.to,max},read);
  if(!event.issued){held.push({request:order,reason:event.message});continue;}
  accepted.push({desk:order.desk,packet:event.packet});
  actual+=event.packet.bytes;
 }
 const payload={format:"VENUE-DELIVERY-1",through,budget,actual,accepted,held};
 return {...payload,stamp:digest(Buffer.from(JSON.stringify(payload)))};
}

export function acceptVenue(raw:unknown,desk:string){
 key(desk);
 const value=view(raw,["format","through","budget","actual","accepted","held","stamp"]);
 if(value.format!=="VENUE-DELIVERY-1"||!Array.isArray(value.accepted)||!Array.isArray(value.held)||
    value.accepted.length+value.held.length>40) throw new TypeError("unsupported venue dispatch format");
 const through=number(value.through,0,4_000_000_000,"dispatch observation time");
 const budget=number(value.budget,1,batchLimit,"dispatch capacity");
 const actual=number(value.actual,0,budget,"declared physical budget use");
 const body={format:value.format,through,budget,actual,accepted:value.accepted,held:value.held};
 if(value.stamp!==digest(Buffer.from(JSON.stringify(body)))) throw new RangeError("venue dispatch stamp differs");
 const keys=new Set<string>();
 const input=[];
 const unresolved=[];
 let size=0;
 for(const cell of value.accepted){
  const row=view(cell,["desk","packet"]);
  const owner=key(row.desk);
  const item=replayHandset(row.packet);
  if(item.scope.through!==through) throw new RangeError("program packet has different observation time");
  const index=[owner,item.scope.session,item.scope.from,item.scope.to].join(":");
  if(keys.has(index)) throw new RangeError("delivery has a repeated session");
  keys.add(index);
  size+=item.physical;
  if(owner===desk)input.push(item);
 }
 if(size!==actual) throw new RangeError("venue dispatch physical total is inaccurate");
 for(const cell of value.held){
  const row=view(cell,["request","reason"]);
  const [requested]=requests([row.request]);
  if(typeof row.reason!=="string"||!row.reason) throw new TypeError("venue wait reason is missing");
  const index=[requested.desk,requested.session,requested.from,requested.to].join(":");
  if(keys.has(index)) throw new RangeError("venue wait entry is repeated");
  keys.add(index);
  if(requested.desk===desk)unresolved.push({request:requested,reason:row.reason});
 }
 const source=uniqueEvidence(input.flatMap(row=>row.positions));
 return {desk,through,input,unresolved,distinctPhysical:source.reduce((n,row)=>n+row.end-row.start,0)};
}

function evidenceKey(row:Evidence){return [row.channel,row.start,row.end,row.hash].join(":");}
export async function refreshHandset(old:unknown,lineup:Lineup,through:number,max:number,read:Reader){
 const prior=replayHandset(old);
 number(through,prior.scope.through,4_000_000_000,"refreshed observation time");
 const next=await formatHandset(lineup,{...prior.scope,through,max},read);
 const available=[];
 const absent=[];
 for(const row of prior.positions){
  const bytes=await read(row);
  if(bytes && bytes.length===row.end-row.start && digest(bytes)===row.hash) available.push(row);
  else absent.push(row);
 }
 if(!next.issued)return {updated:false as const,prior:prior.show,reason:next.message,available,absent};
 const current=replayHandset(next.packet);
 const proved=new Set(available.map(evidenceKey));
 const added=current.positions.filter(row=>!proved.has(evidenceKey(row)));
 return {updated:true as const,prior:prior.show,current:current.show,packet:next.packet,available,absent,added,
  addedBytes:added.reduce((n,row)=>n+row.end-row.start,0)};
}
