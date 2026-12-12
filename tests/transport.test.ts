import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {collectLineup} from "../src/playlist/intake.js";
import {digest} from "../src/playlist/sequence.js";
import {duplicateCheck,formatHandset,replayHandset} from "../src/switchboard/handset.js";
import {acceptVenue,refreshHandset,sendToVenues} from "../src/switchboard/transport.js";
import {listArchive,loadHandset,saveHandset} from "../src/switchboard/archive.js";
import {cueMatrix} from "../src/screen/cue-matrix.js";
import {approval,bytes,cue,lineups,outage,reader} from "../examples/cues.js";

const request={session:"SHOW-A",through:30,from:0,to:120,max:8192};
const feed=(update:unknown[]=[])=>[...lineups(),{channel:"EXTRA",bytes:bytes(update)}];

test("independently replayed venue checklist agrees with all three lines and exact ranges",async()=>{
 const files=feed(), input=collectLineup(files,1);
 const outcome=await formatHandset(input,request,reader(files));
 assert.ok(outcome.issued);
 const draft=replayHandset(outcome.packet);
 assert.equal(draft.show.session,"SHOW-A");
 assert.equal(draft.show.hall,"HALL-A");
 assert.equal(draft.show.windows.length,1);
 assert.deepEqual(draft.show.windows[0].conditions.map(row=>row.line),["picture","sound","assist"]);
 assert.equal(draft.positions.length,7);
 assert.equal(draft.physical,draft.positions.reduce((n,row)=>n+row.end-row.start,0));
 assert.deepEqual(JSON.parse(JSON.stringify(draft)),draft);
});

test("only requested approved interval can be issued when sound is held elsewhere",async()=>{
 const files=feed([outage("OFF","SHOW-A","sound",60,10)]);
 const input=collectLineup(files,13), read=reader(files);
 const full=await formatHandset(input,request,read);
 const first=await formatHandset(input,{...request,to:60},read);
 const late=await formatHandset(input,{...request,from:70},read);
 assert.ok(!full.issued&&first.issued&&late.issued);
 assert.equal(full.message,"some screening intervals are not ready");
 assert.deepEqual("held" in full && full.held?.map(row=>[row.from,row.to]),[[60,70]]);
 assert.equal(replayHandset(first.packet).show.windows[0].end,60);
 assert.equal(replayHandset(late.packet).show.windows[0].start,70);
});

test("zero physical availability is different from inability to replay a frozen program",async()=>{
 const files=feed(), input=collectLineup(files,10);
 const issued=await formatHandset(input,request,reader(files));
 assert.ok(issued.issued);
 const known=await duplicateCheck(issued.packet,async()=>null);
 assert.equal(known.available,false);
 assert.equal(known.missing.length,7);
 assert.equal(known.saved.show.session,"SHOW-A");
 assert.equal((await duplicateCheck(issued.packet,reader(files))).available,true);
 assert.throws(()=>replayHandset({...issued.packet,hash:"invalid"}),/digest/);
});

test("proof reader is independent of transport size and narrow capacity",async()=>{
 const files=feed(),input=collectLineup(files,1);
 const result=await formatHandset(input,request,reader(files));
 assert.ok(result.issued);
 const exact=await formatHandset(input,{...request,max:result.packet.bytes},reader(files));
 const low=await formatHandset(input,{...request,max:result.packet.bytes-1},reader(files));
 assert.ok(exact.issued && !low.issued);
 assert.equal(exact.packet.bytes,result.packet.bytes);
 assert.match(low.message,/budget/);
 assert.equal(low.bytes,result.packet.bytes);
 const missing=await formatHandset(input,request,async()=>null);
 assert.ok(!missing.issued);
 assert.match(missing.message,/changed/);
});

test("mutated evidence cannot establish a false physical range or approval",async()=>{
 const files=feed(),input=collectLineup(files,1);
 const chosen=await formatHandset(input,request,reader(files));
 assert.ok(chosen.issued);
 const result=chosen.packet;
 const recast={...result,scope:{...result.scope,session:"OTHER"}};
 assert.throws(()=>replayHandset(recast),/outside/);
 const rotated={...result,evidence:result.evidence.slice(1).concat(result.evidence[0])};
 assert.throws(()=>replayHandset(rotated),/cannot be reproduced/);
 const byteChanged={...result,evidence:[{...result.evidence[0],value:"A"},...result.evidence.slice(1)]};
 assert.throws(()=>replayHandset(byteChanged),/physical length/);
 assert.throws(()=>replayHandset({...result,bytes:result.bytes-1}),/physical length/);
});

test("delivery budget and one held venue's requested window do not interfere with valid venue",async()=>{
 const files=feed([outage("SOUND-HOLD","SHOW-A","sound",60,10)]);
 const input=collectLineup(files,8), read=reader(files);
 const asks=[{desk:"HOLD",session:"SHOW-A",from:50,to:90,allowance:8192},
  {desk:"READY",session:"SHOW-A",from:0,to:40,allowance:8192}];
 const result=await sendToVenues(input,asks,30,16_384,read);
 assert.equal(result.accepted.length,1);
 assert.equal(result.held.length,1);
 const one=acceptVenue(result,"READY");
 assert.equal(one.input[0].show.windows[0].end,40);
 assert.ok(one.distinctPhysical>0);
 const second=acceptVenue(result,"HOLD");
 assert.equal(second.input.length,0);
 assert.equal(second.unresolved[0].request.from,50);
 const tooSmall=await sendToVenues(input,asks,30,result.actual-1,read);
 assert.equal(tooSmall.accepted.length,0);
 assert.ok(tooSmall.held.some(row=>row.request.desk==="READY" && /budget/.test(row.reason)));
 const {stamp:_stamp,...body}=result;
 const forged={...body,actual:0};
 assert.throws(()=>acceptVenue({...forged,stamp:digest(Buffer.from(JSON.stringify(forged)))},"READY"),/inaccurate/);
});

test("refreshed program changes only after new actual approval",async()=>{
 const past=feed(), before=collectLineup(past,1);
 const chosen=await formatHandset(before,request,reader(past));
 assert.ok(chosen.issued);
 const old=cue("SHOW-A","MUSIC","sound");
 const next={...old,revision:2,seen:32,language:"en"};
 const one={...approval(next,"approve",36),id:"LATE-OK"};
 const later=feed([next,one]);
 const stabilized=collectLineup(later,6);
 const waiting=await refreshHandset(chosen.packet,stabilized,34,8192,reader(later));
 assert.ok(!waiting.updated);
 assert.match(waiting.reason,/not ready/);
 const current=await refreshHandset(chosen.packet,stabilized,36,8192,reader(later));
 assert.ok(current.updated);
 assert.equal(current.prior.windows[0].conditions[1].version,1);
 assert.equal(current.current.windows[0].conditions[1].version,2);
 assert.equal(current.added.length,2);
 assert.ok(current.addedBytes>100);
 assert.equal(current.absent.length,0);
});

test("stored screening guide preserves its version and supports archive lookup",async()=>{
 const files=feed(),input=collectLineup(files,1);
 const issued=await formatHandset(input,request,reader(files));
 const newer=await formatHandset(input,{...request,through:32},reader(files));
 assert.ok(issued.issued&&newer.issued);
 const work=await mkdtemp(join(tmpdir(),"show-packet-"));
 try{
  const a=join(work,"a.json"),b=join(work,"b.json"),bad=join(work,"bad.json");
  const first=await saveHandset(a,issued.packet);
  await saveHandset(b,newer.packet);
  await assert.rejects(saveHandset(a,newer.packet),{code:"EEXIST"});
  assert.deepEqual((await readdir(work)).sort(),["a.json","b.json"]);
  assert.equal(first.show,"SHOW-A");
  assert.ok(first.storedBytes>first.evidenceBytes);
  assert.equal((await loadHandset(a)).verified.scope.through,30);
  await writeFile(bad,"{");
  const index=await listArchive([bad,b,a],"HALL-A",10);
  assert.equal(index.entries.length,2);
  assert.equal(index.discarded.length,1);
  assert.equal(index.proof,first.evidenceBytes);
  assert.deepEqual(index.entries.map(row=>row.cutoff),[30,32]);
 }finally{await rm(work,{recursive:true,force:true});}
});

test("displayed cue matrix keeps readiness separate from presence while reading bounded spans",()=>{
 const layout=feed([outage("OFF","SHOW-A","sound",10,12)]);
 const input=collectLineup(layout,17);
 const run=cueMatrix(input,"SHOW-A",30,1);
 assert.ok(run.available);
 assert.equal(run.mixedHolds,1);
 const sound=run.ranges.find(row=>row.line==="sound")!;
 const picture=run.ranges.find(row=>row.line==="picture")!;
 assert.equal(sound.confirmed,108);
 assert.equal(sound.missing,12);
 assert.equal(picture.confirmed,120);
 assert.equal(picture.blocked,12);
 assert.equal(picture.available.length,1);
 assert.equal(picture.remaining,1);
});
