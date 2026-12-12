import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {readLineup,manifest} from "../src/playlist/intake.js";
import {Screening} from "../src/screen/availability.js";
import {formatHandset} from "../src/switchboard/handset.js";
import {loadHandset,saveHandset} from "../src/switchboard/archive.js";
import {approval,bytes,cue,lineups,outage,show} from "./cues.js";

const dir=await mkdtemp(join(tmpdir(),"cinema-acceptance-"));
try{
 const sound=cue("SHOW-B","SONG-B","sound");
 const listing=[...lineups(),{channel:"REVISIONS",bytes:Buffer.concat([
  bytes([outage("LOSS","SHOW-A","sound",55,15),show("SHOW-B","HALL-B"),sound]),
  bytes([approval(sound)]).subarray(0,-5),
 ])}];
 const manifestFile=join(dir,"manifest.json");
 const references=listing.map(({channel},i)=>({channel,path:join(dir,String(i)+".jsons")}));
 await writeFile(manifestFile,JSON.stringify(references));
 for(const [i,entry] of listing.entries())await writeFile(references[i].path,entry.bytes);
 const locations=await manifest(manifestFile);
 const small=await readLineup(locations,1),large=await readLineup(locations,65536);
 assert.deepEqual(small.target,large.target);
 assert.equal(small.target.issues.length,1);
 const showA=new Screening(large.target,25).prepare("SHOW-A");
 assert.ok(showA.available);
 assert.deepEqual(showA.fragments.map(row=>[row.start,row.end,row.state]),[[0,55,"ready"],[55,70,"held"],[70,120,"ready"]]);
 const request={session:"SHOW-A",through:25,from:0,to:55,max:8192};
 const issue=await formatHandset(small.target,request,small.read);
 assert.ok(issue.issued);
 const output=join(dir,"ready.json");
 await saveHandset(output,issue.packet);
 const done=await loadHandset(output);
 assert.equal(done.verified.show.windows[0].end,55);
 const short=await formatHandset(large.target,{...request,max:issue.packet.bytes-1},large.read);
 assert.equal(short.issued,false);
 console.log(JSON.stringify({sourceNotice:small.target.issues,visible:showA.fragments.map(row=>[row.start,row.end,row.state]),
  approved:done.verified.show.windows[0],evidenceBytes:done.verified.physical}));
}finally{await rm(dir,{recursive:true,force:true});}
