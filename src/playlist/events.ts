import {key,number,view} from "./sequence.js";
export const layers=["picture","sound","assist"] as const;
export type Layer=typeof layers[number];
type Common={id:string;session:string;seen:number;revision:number};
export type Session=Common & {type:"session";hall:string;title:string;duration:number;assisted:boolean};
export type Cue=Common & {type:"cue";cue:string;layer:Layer;offset:number;length:number;origin:string;digest:string;language:string};
export type Confirmation=Common & {type:"confirm";cue:string;layer:Layer;version:number;mode:"approve"|"withdraw";operator:string};
export type Blackout=Common & {type:"blackout";layer:Layer;offset:number;length:number;reason:string};
export type Event=Session|Cue|Confirmation|Blackout;
export const TICKS=3_600_000;
const CLOCK=4_000_000_000;

function common(o:Record<string,unknown>):Common {
 return {id:key(o.id),session:key(o.session),seen:number(o.seen,0,CLOCK,"arrival time"),revision:number(o.revision,1,3000,"cue revision")};
}
export function line(value:unknown):Layer{
 if(!layers.includes(value as Layer)) throw new TypeError("unknown screening line");
 return value as Layer;
}
function words(value:unknown,limit:number){
 if(typeof value!=="string" || !value.trim() || Buffer.byteLength(value)>limit || /[\p{Cc}\p{Cs}]/u.test(value)) {
  throw new TypeError("invalid screening text");
 }
 return value;
}
function interval(o:Record<string,unknown>){
 const offset=number(o.offset,0,TICKS-1,"cue offset");
 return {offset,length:number(o.length,1,TICKS-offset,"cue duration")};
}

export function interpret(raw:unknown):Event{
 const fields=["type","id","session","seen","revision"];
 switch ((raw as {type?:unknown}|null)?.type){
  case "session":{
   const o=view(raw,[...fields,"hall","title","duration","assisted"]);
   if(typeof o.assisted!=="boolean") throw new TypeError("screening assist requirement must be boolean");
   return {type:"session",...common(o),hall:key(o.hall),title:words(o.title,300),
    duration:number(o.duration,1,TICKS,"screen duration"),assisted:o.assisted};
  }
  case "cue":{
   const o=view(raw,[...fields,"cue","layer","offset","length","origin","digest","language"]);
   if(typeof o.digest!=="string" || !/^[a-f0-9]{64}$/.test(o.digest)) throw new TypeError("cue digest is not a value");
   if(typeof o.language!=="string" || !/^[a-z]+(?:-[a-z]+)?$/.test(o.language) || o.language.length>12) {
    throw new TypeError("unsupported cue language");
   }
   return {type:"cue",...common(o),cue:key(o.cue),layer:line(o.layer),...interval(o),
    origin:key(o.origin),digest:o.digest,language:o.language};
  }
  case "confirm":{
   const o=view(raw,[...fields,"cue","layer","version","mode","operator"]);
   if(o.mode!=="approve" && o.mode!=="withdraw") throw new TypeError("unknown cue approval state");
   return {type:"confirm",...common(o),cue:key(o.cue),layer:line(o.layer),
    version:number(o.version,1,3000,"cue version"),mode:o.mode,operator:key(o.operator)};
  }
  case "blackout":{
   const o=view(raw,[...fields,"layer","offset","length","reason"]);
   return {type:"blackout",...common(o),layer:line(o.layer),...interval(o),reason:words(o.reason,300)};
  }
  default:throw new TypeError("invalid screening event kind");
 }
}
