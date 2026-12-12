import {randomUUID} from "node:crypto";
import {link,open,unlink} from "node:fs/promises";
import {basename,dirname,join,resolve} from "node:path";
import {readLocal,uniqueEvidence} from "../playlist/intake.js";
import {number,key} from "../playlist/sequence.js";
import {replayHandset} from "./handset.js";

const maxFile=6*1024*1024;
export async function saveHandset(path:string,value:unknown){
 const records=replayHandset(value);
 const body=Buffer.from(JSON.stringify(value)+"\n");
 number(body.length,1,maxFile,"serialized screening receipt length");
 const target=resolve(path);
 const temporary=join(dirname(target),"."+basename(target)+"."+randomUUID()+".working");
 const staged=await open(temporary,"wx",0o600);
 try{
  try{
   await staged.writeFile(body);
   await staged.sync();
  }finally{await staged.close();}
  await link(temporary,target);
 }finally{await unlink(temporary);}
 return {target,show:records.show.session,evidenceBytes:records.physical,storedBytes:body.length};
}

export async function loadHandset(path:string){
 const bytes=await readLocal(path,maxFile);
 const payload:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 return {payload,verified:replayHandset(payload)};
}
export async function listArchive(paths:string[],hall:string,maximum:number){
 key(hall);
 number(paths.length,1,36,"hall archive count");
 number(maximum,1,250,"hall archive display count");
 const history=[];
 const discarded=[];
 for(const path of paths){
  let record;
  try{record=await loadHandset(path);}
  catch(error){
   if(!(error instanceof Error)) throw error;
   discarded.push({path,reason:error.message});
   continue;
  }
  if(record.verified.show.hall===hall)history.push({path,receipt:record.verified});
 }
 history.sort((a,b)=>a.receipt.scope.through-b.receipt.scope.through ||
   a.receipt.show.session.localeCompare(b.receipt.show.session,"en") || a.path.localeCompare(b.path,"en"));
 const sources=uniqueEvidence(history.flatMap(row=>row.receipt.positions));
 const received=history.map(({path,receipt})=>({path,session:receipt.show.session,cutoff:receipt.scope.through,
  windows:receipt.show.windows.length,from:receipt.scope.from,to:receipt.scope.to,physical:receipt.physical}));
 return {hall,entries:received.slice(0,maximum),discarded,omitted:Math.max(0,received.length-maximum),
   proof:sources.reduce((n,row)=>n+row.end-row.start,0)};
}
