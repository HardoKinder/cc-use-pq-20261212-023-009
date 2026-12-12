import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Sequence,type Signal,digest} from "../src/playlist/sequence.js";
import {interpret,type Event} from "../src/playlist/events.js";
import {collectLineup,manifest,readLineup,readLocal} from "../src/playlist/intake.js";
import {channelInventory,analyzeCueReferences} from "../src/playlist/provenance.js";
import {compareInputs,partitions,probeReplacement} from "../src/playlist/comparison.js";
import {bytes,cue,show,lineups,reader} from "../examples/cues.js";

function collect(byteString:Buffer,width:number){
 const output:Signal<Event>[]=[];
 const session=new Sequence(interpret,event=>output.push(event));
 for(let at=0;at<byteString.length;at+=width){
  session.push(byteString.subarray(at,at+width));
 }
 session.end();
 return output;
}

test("reading marker, JSON, newline and Unicode independently does not change spans",()=>{
 const packet=bytes([show("SHOW-A"),cue("SHOW-A","SCENE","picture")]);
 const one=collect(packet,1);
 const all=collect(packet,65536);
 assert.deepEqual(one,all);
 assert.deepEqual(collect(packet,13),all);
 assert.equal(one.length,2);
 for(const entry of one){
  assert.ok(entry.kind==="record");
  assert.equal(entry.span.hash,digest(packet.subarray(entry.span.start,entry.span.end)));
 }
});

test("a truncated later cue does not discard a previous complete approval",()=>{
 const valid=bytes([show("SHOW-A")]);
 const next=bytes([{...show("SHOW-B"),title:"末尾来件"}]);
 const mark=next.indexOf(Buffer.from("末尾来件"));
 const truncated=Buffer.concat([valid,next.subarray(0,mark+2)]);
 const result=collect(truncated,1);
 assert.deepEqual(result,collect(truncated,51));
 assert.equal(result[0].kind,"record");
 assert.equal(result[1].kind,"bad");
 if(result[1].kind!=="bad")throw Error("expected truncated marker");
 assert.equal(result[1].start,valid.length+1);
 assert.equal(result[1].end,truncated.length);
 assert.match(result[1].reason,/inside a record/);
});

test("line without a terminator can be set aside at the next declared boundary",()=>{
 const before=bytes([show("SHOW-A")]);
 const other=bytes([show("SHOW-B")]);
 const material=Buffer.concat([before.subarray(0,-1),other]);
 const logs=collect(material,3);
 assert.equal(logs.length,2);
 assert.equal(logs[0].kind,"bad");
 assert.equal(logs[1].kind,"record");
 if(logs[0].kind!=="bad"||logs[1].kind!=="record")throw Error("expected a recovered second record");
 assert.match(logs[0].reason,/interrupted/);
 assert.equal(logs[1].value.session,"SHOW-B");
 assert.deepEqual(logs,collect(material,1));
});

test("invalid UTF-8, malformed JSON and unsupported fields leave later valid records available",()=>{
 const defectA=Buffer.from([0x1e,0xff,10]);
 const defectB=Buffer.from([0x1e,123,10]);
 const defectC=bytes([{...show("SHOW-X"),promoted:true}]);
 const full=bytes([show("SHOW-D")]);
 const material=Buffer.concat([defectA,defectB,defectC,full]);
 const result=collect(material,15);
 assert.deepEqual(result.map(row=>row.kind),["bad","bad","bad","record"]);
 assert.deepEqual(result,collect(material,1));
 const last=result.at(-1);
 assert.ok(last?.kind==="record");
 assert.equal(last.value.session,"SHOW-D");
});

test("very long cue stretches do not allocate an unbounded buffer or lose an unrelated marker",()=>{
 const long=Buffer.concat([Buffer.of(0x1e),Buffer.alloc(49*1024,65),Buffer.of(10)]);
 const data=Buffer.concat([long,bytes([show("SAFE")])]);
 const result=collect(data,170);
 assert.equal(result.length,2);
 assert.ok(result[0].kind==="bad" && result[1].kind==="record");
 assert.match(result[0].reason,/malformed cue/);
 assert.equal(result[1].value.session,"SAFE");
 assert.deepEqual(result,collect(data,1));
});

test("partition comparisons include independently meaningful cue source appearance",()=>{
 const files=lineups();
 const report=partitions(files,[1,7,65536]);
 assert.equal(report.equivalent,true);
 assert.equal(report.entries[0].events,7);
 const missing=files.filter(row=>row.channel!=="AUDIO");
 const delta=compareInputs(files,missing,30,20_000);
 assert.equal(delta.changed[0].session,"SHOW-A");
 assert.equal(delta.changed[0].previous?.confirmed,120);
 assert.equal(delta.changed[0].current?.confirmed,0);
 assert.throws(()=>compareInputs(files,missing,30,5),/capacity/);
});

test("an invalid replacement feed is detected without mutating existing sources",()=>{
 const files=lineups(), main=files.find(row=>row.channel==="AUDIO")!;
 const later={...main,bytes:main.bytes.subarray(0,-1)};
 const observed=probeReplacement(files,later,30,20_000);
 assert.ok(!observed.authorized);
 assert.match(observed.why,/incomplete/);
 assert.ok(observed.specific && observed.specific.length===1);
 const unknown=probeReplacement(files,{...later,channel:"UNREGISTERED"},30,20_000);
 assert.ok(!unknown.authorized);
 assert.equal(collectLineup(files,2).issues.length,0);
});

test("filesystem intake matches memory and checks changed physical ranges",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"cue-source-"));
 try{
  const files=lineups();
  const entries=files.map(({channel},i)=>({channel,path:join(dir,String(i)+".jsons")}));
  for(const [i,file] of files.entries())await writeFile(entries[i].path,file.bytes);
  const path=join(dir,"manifest.json");
  await writeFile(path,JSON.stringify(entries));
  const item=await readLineup(await manifest(path),3);
  assert.deepEqual(item.target,collectLineup(files,1));
  const point=item.target.events.find(row=>row.evidence.channel==="SCHEDULE")!.evidence;
  assert.ok(await item.read(point));
  await writeFile(entries[0].path,Buffer.alloc(files[0].bytes.length));
  assert.equal(await item.read(point),null);
  await assert.rejects(readLocal(entries[1].path,1),/allowed/);
  await writeFile(path,JSON.stringify([entries[0],entries[0]]));
  await assert.rejects(manifest(path),/repeats/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("source reports measure recovered and absent material together",async()=>{
 const files=lineups(), lineup=collectLineup(files,19);
 const current=channelInventory(lineup,"AUDIO",10);
 assert.ok(current.known);
 assert.equal(current.shows[0].events,2);
 assert.equal(current.origin.events,2);
 const full=await analyzeCueReferences(lineup,"SHOW-A",30,20000,reader(files));
 assert.equal(full.actual,7);
 assert.equal(full.missing,0);
 const small=await analyzeCueReferences(lineup,"SHOW-A",30,full.used-1,reader(files));
 assert.ok(small.missing>0);
 assert.ok(small.rejected.some(row=>/allowance/.test(row.reason)));
 const lost=await analyzeCueReferences(lineup,"SHOW-A",30,20000,reader(files.slice(1)));
 assert.equal(lost.actual,6);
 assert.match(lost.rejected[0].reason,/read/);
});
