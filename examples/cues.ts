import {digest,type Span} from "../src/playlist/sequence.js";
import type {Layer,Session,Cue,Confirmation,Blackout} from "../src/playlist/events.js";

export function show(session:string,hall="HALL-A",assisted=true):Session{
 return {type:"session",id:"SCHED-"+session,session,hall,assisted,seen:10,revision:1,title:"放映 " + session,duration:120};
}
export function cue(session:string,name:string,layer:Layer,offset=0,length=120):Cue{
 return {type:"cue",id:"CUE-"+name,session,cue:name,layer,offset,length,seen:12,revision:1,
  origin:"SRC-"+name,digest:digest(Buffer.from(session+name)),language:"zh"};
}
export function approval(item:Cue,mode:Confirmation["mode"]="approve",at=15):Confirmation{
 return {type:"confirm",id:mode==="approve"?"OK-"+item.cue:"STOP-"+item.cue,session:item.session,cue:item.cue,layer:item.layer,
  revision:1,version:item.revision,mode,seen:at,operator:"HOUSE"};
}
export function outage(id:string,session:string,layer:Layer,offset:number,length:number,seen=22):Blackout{
 return {type:"blackout",id,session,layer,offset,length,seen,revision:1,reason:"现场调试影响该路"};
}
export function bytes(items:unknown[]){
 return Buffer.concat(items.map(item=>Buffer.concat([Buffer.of(0x1e),Buffer.from(JSON.stringify(item)),Buffer.of(10)])));
}
export function lineups(session="SHOW-A",assisted=true,hall="HALL-A"){
 const images=cue(session,"SCENE","picture"),sound=cue(session,"MUSIC","sound"),help=cue(session,"SUB","assist");
 return [
  {channel:"SCHEDULE",bytes:bytes([show(session,hall,assisted)])},
  {channel:"VISUAL",bytes:bytes([images,approval(images)])},
  {channel:"AUDIO",bytes:bytes([sound,approval(sound)])},
  {channel:"ASSISTANCE",bytes:bytes([help,approval(help)])},
 ];
}
export function reader(files:{channel:string;bytes:Buffer}[]){
 const relevant=new Map(files.map(row=>[row.channel,row.bytes]));
 return async (range:Span & {channel:string})=>{
  const bytes=relevant.get(range.channel)?.subarray(range.start,range.end);
  return bytes && digest(bytes)===range.hash?bytes:null;
 };
}
