import {createHash} from "node:crypto";

const mark=0x1e;
const newline=0x0a;
const cap=48*1024;
const maxRecords=18_000;
const maxInput=18*1024*1024;
const utf8=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});

export type Span={start:number;end:number;hash:string};
export type Signal<T>=
 | {kind:"record";value:T;span:Span}
 | {kind:"bad";start:number;end:number;reason:string};

export function digest(bytes:Uint8Array) { return createHash("sha256").update(bytes).digest("hex"); }
export function number(value:unknown,min:number,max:number,field:string){
 if(typeof value!=="number" || !Number.isSafeInteger(value) || value<min || value>max) throw new RangeError(field+" is outside its range");
 return value;
}
export function key(value:unknown) {
 if(typeof value!=="string" || !/^[A-Z][A-Z0-9_-]{0,40}$/.test(value)) throw new TypeError("invalid cinema cue code");
 return value;
}
export function view(value:unknown,keys:string[]){
 if(!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).length!==keys.length ||
    keys.some(key=>!Object.hasOwn(value,key))) throw new TypeError("cue record has unknown or missing fields");
 return value as {[key:string]:unknown};
}

export class Sequence<T> {
 private readonly payload=Buffer.alloc(cap);
 private offset=0;
 private start=0;
 private used=0;
 private records=0;
 private mode:"before"|"reading"|"skipping"|"ended"="before";
 private exceeded=false;

 constructor(private readonly decode:(value:unknown)=>T,private readonly signal:(value:Signal<T>)=>void){}

 private bad(reason:string,to:number){this.signal({kind:"bad",start:this.start,end:to,reason});}
 private next(){
  this.start=this.offset;
  this.mode="reading";
  this.used=0;
 }
 private deliver(){
  const body=this.payload.subarray(0,this.used);
  this.records++;
  try {
   if(this.records>maxRecords) throw new RangeError("cue stream record limit exceeded");
   const content:unknown=JSON.parse(utf8.decode(body));
   const value=this.decode(content);
   this.signal({kind:"record",value,span:{start:this.start,end:this.offset-1,hash:digest(body)}});
  }catch(error){
   if(!(error instanceof RangeError || error instanceof TypeError || error instanceof SyntaxError)) throw error;
   this.bad(error.message,this.offset-1);
  }
  this.start=this.offset;
  this.mode="before";
  this.used=0;
 }
 push(block:Uint8Array){
  if(this.mode==="ended") throw new TypeError("cue stream already finished");
  if(this.exceeded) return;
  for(const byte of block){
   if(this.offset===maxInput || this.records>=maxRecords){
    this.bad("cue input exceeded the allowed limit",this.offset);
    this.exceeded=true;
    break;
   }
   this.offset++;
   if(byte===mark){
    if(this.mode==="reading") this.bad("cue record was interrupted before its line ending",this.offset-1);
    else if(this.mode==="skipping") this.bad("malformed cue stretch skipped through next separator",this.offset-1);
    this.next();
    continue;
   }
   if(this.mode==="skipping") continue;
   if(this.mode==="before"){
    if(byte===0x20 || byte===newline || byte===0x0d || byte===0x09) continue;
    this.start=this.offset-1;
    this.mode="skipping";
    continue;
   }
   if(byte===newline){this.deliver();continue;}
   if(this.used===cap){this.mode="skipping";continue;}
   this.payload[this.used++]=byte;
  }
 }
 end(){
  if(this.mode==="ended") return;
  if(!this.exceeded && this.mode!=="before") this.bad(
   this.mode==="reading"?"cue stream ends inside a record":"cue stream ends in unreadable bytes",this.offset);
  this.mode="ended";
 }
}
