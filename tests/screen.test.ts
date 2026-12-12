import test from "node:test";
import assert from "node:assert/strict";
import {collectLineup} from "../src/playlist/intake.js";
import {Screening} from "../src/screen/availability.js";
import {focus,missingFeed,reviewAll,sourceForLayer} from "../src/screen/inspection.js";
import {compareSession,showBlocking} from "../src/screen/reconcile.js";
import {venueGrid,compareGrid} from "../src/screen/hall-grid.js";
import {fallbackPlan} from "../src/screen/fallback.js";
import {clipReview,coverageByLanguage,windowReport} from "../src/screen/projections.js";
import {observeChange} from "../src/screen/change-control.js";
import {makeRunbook} from "../src/switchboard/runbook.js";
import {reserveBreaks} from "../src/switchboard/intermission.js";
import {approval,bytes,cue,lineups,outage,show} from "../examples/cues.js";

const addon=(items:unknown[])=>({channel:"EXTRA",bytes:bytes(items)});
const all=(items:unknown[] = [],width=7)=>collectLineup([...lineups(),addon(items)],width);

test("only when all required independent cue approvals exist does screening open",()=>{
 const catalogue=all();
 const checked=new Screening(catalogue,15).prepare("SHOW-A");
 assert.ok(checked.available);
 assert.equal(checked.duration,120);
 assert.deepEqual(checked.required,["picture","sound","assist"]);
 assert.equal(checked.fragments.length,1);
 assert.equal(checked.fragments[0].state,"ready");
 const early=new Screening(catalogue,14).prepare("SHOW-A");
 assert.ok(early.available);
 assert.equal(early.fragments[0].state,"held");
 assert.equal(early.fragments[0].why.length,3);
 const actual=reviewAll(catalogue,15,5);
 assert.equal(actual.screenings[0].readyTicks,120);
});

test("verified outage holds only specific time and transmission line",()=>{
 const affected=all([outage("SOUND-OFF","SHOW-A","sound",34,11)]);
 const state=new Screening(affected,27).prepare("SHOW-A");
 assert.ok(state.available);
 assert.deepEqual(state.fragments.map(row=>[row.start,row.end,row.state]),[[0,34,"ready"],[34,45,"held"],[45,120,"ready"]]);
 const details=showBlocking(affected,"SHOW-A",27,12);
 assert.ok(details.available);
 assert.equal(details.heldTicks,11);
 assert.match(details.details[0].reason,/sound has a verified blackout/);
 const window=focus(affected,"SHOW-A",27,30,50);
 assert.ok(window.available);
 assert.deepEqual(window.rows.map(row=>row.end-row.start),[4,11,5]);
});

test("receipt withdrawal applies only at actual seen time and to the intended version",()=>{
 const old=cue("SHOW-A","MUSIC","sound");
 const revisions=[approval(old,"withdraw",27)];
 const feed=all(revisions);
 const before=new Screening(feed,26).prepare("SHOW-A");
 const after=new Screening(feed,27).prepare("SHOW-A");
 assert.ok(before.available&&after.available);
 assert.equal(before.fragments[0].state,"ready");
 assert.equal(after.fragments[0].state,"held");
 assert.match(after.problems[0].message,/withdrawn/);
 const revision={...old,revision:2,seen:30,language:"en"};
 const newGate={...approval(revision,"approve",32),id:"CONFIRM-V2"};
 const renewed=all([...revisions,revision,newGate]);
 const final=new Screening(renewed,32).prepare("SHOW-A");
 assert.ok(final.available);
 assert.equal(final.fragments[0].channels.sound?.version,2);
 assert.equal(final.fragments[0].channels.sound?.language,"en");
 const history=compareSession(renewed,"SHOW-A",25,32,10);
 assert.ok(history.aligned);
 assert.ok(history.compared.find(row=>row.layer==="sound")?.changes.length);
});

test("overlapping eligible sound variants wait for a separate conflict decision",()=>{
 const pending=cue("SHOW-A","ALT","sound",30,30);
 const data=all([pending,approval(pending)]);
 const actual=new Screening(data,17).prepare("SHOW-A");
 assert.ok(actual.available);
 assert.equal(actual.fragments[1].state,"held");
 assert.match(actual.fragments[1].why[0],/overlapping approved/);
 assert.equal(actual.fragments[1].channels.sound,undefined);
 const references=sourceForLayer(data,"SHOW-A","sound",17,20);
 assert.ok(references.available);
 assert.deepEqual(references.ranges.map(row=>[row.start,row.end]),[[0,30],[60,120]]);
});

test("screenings without assist requirements may use independently confirmed sound and picture",()=>{
 const sources=lineups("SHOW-B",false).filter(row=>row.channel!=="ASSISTANCE");
 const nodes=collectLineup(sources,1);
 const actual=new Screening(nodes,25).prepare("SHOW-B");
 assert.ok(actual.available);
 assert.deepEqual(actual.required,["picture","sound"]);
 assert.equal(actual.fragments[0].state,"ready");
 const lost=missingFeed(nodes,"AUDIO",25,"SHOW-B");
 assert.ok(lost.available);
 assert.equal(lost.lost,120);
 assert.equal(lost.nearby.length,2);
 assert.ok(lost.lostBytes>50);
});

function paired(){
 const another=lineups("SHOW-B").map(row=>({...row,channel:row.channel+"-B"}));
 return collectLineup([...lineups(),...another],5);
}
function time(session:string,from:number,until:number,turnaround=0){
 return {session,hall:"HALL-A",from,until,turnaround};
}

test("venue grid requires an empty room after turnaround before accepting a second showing",()=>{
 const lineup=paired();
 const blocked=[time("SHOW-A",0,120,15),time("SHOW-B",130,280)];
 const accepted=venueGrid(lineup,blocked,30,16000);
 assert.equal(accepted.accepted.length,1);
 assert.match(accepted.held[0].reason??"",/turnover gap/);
 const near=[blocked[0],time("SHOW-B",135,280)];
 const actual=venueGrid(lineup,near,30,16000);
 assert.equal(actual.accepted.length,2);
 assert.equal(actual.held.length,0);
 const less=venueGrid(lineup,near,30,actual.physical-1);
 assert.equal(less.accepted.length,1);
 assert.match(less.held[0].reason??"",/capacity/);
 const evidence=compareGrid(lineup,near,14,30,16000);
 assert.deepEqual(evidence.changes.map(row=>row.session),["SHOW-A","SHOW-B"]);
});

test("a fully verified reserve can cover only the affected time in the current hall",()=>{
 const backup=lineups("SHOW-B").map(row=>({...row,channel:row.channel+"-B"}));
 const primary=[...lineups(),addon([outage("CUE-OFF","SHOW-A","assist",30,10)])];
 const data=collectLineup([...primary,...backup],1);
 const request={session:"SHOW-A",reserve:"SHOW-B",from:20,to:45,hall:"HALL-A"};
 const plan=fallbackPlan(data,request,27,8192);
 assert.ok(plan.known&&plan.dispatchable);
 assert.deepEqual(plan.plan.map(row=>[row.start,row.end,row.use]),[[20,30,"original"],[30,40,"reserve"],[40,45,"original"]]);
 const tight=fallbackPlan(data,request,27,plan.physical-1);
 assert.equal(tight.dispatchable,false);
 const without=collectLineup([...primary,...backup.filter(row=>row.channel!=="ASSISTANCE-B")],9);
 const no=fallbackPlan(without,request,27,8192);
 assert.ok(no.known && "plan" in no);
 assert.equal(no.dispatchable,false);
 assert.equal(no.plan[1].use,"held");
});

test("clip review accounts for shared valid proof only once across inspection windows",()=>{
 const state=all([outage("PICTURE-OFF","SHOW-A","picture",40,10)]);
 const first={id:"CLIP-1",from:0,to:30};
 const second={id:"CLIP-2",from:25,to:60};
 const value=clipReview(state,"SHOW-A",30,[first,second],8192);
 assert.ok(value.available);
 assert.equal(value.accepted.length,2);
 assert.equal(value.accepted[1].held,10);
 assert.equal(value.accepted[1].additional,0);
 const lens=windowReport(state,"SHOW-A",30,30,65);
 assert.ok(lens.available);
 assert.equal(lens.ready,25);
 assert.equal(lens.held,10);
 const language=coverageByLanguage(state,"SHOW-A",30,"picture");
 assert.ok(language.available);
 assert.equal(language.languages[0].ticks,110);
 assert.equal(language.lost,10);
});

test("runbook distinguishes a usable clip from a full show with gaps",()=>{
 const layout=all([outage("OFF","SHOW-A","sound",25,10)]);
 const reply=makeRunbook(layout,[{slot:"SHORT",session:"SHOW-A",hall:"HALL-A",from:100,to:124,firstTick:0,lastTick:24},
  {slot:"BAD",session:"SHOW-A",hall:"HALL-A",from:125,to:145,firstTick:20,lastTick:40}],28,8192);
 assert.equal(reply.ready.length,1);
 assert.equal(reply.ready[0].slot,"SHORT");
 assert.equal(reply.held[0].slot,"BAD");
 assert.deepEqual(reply.held[0].intervals.map(item=>[item.start,item.end]),[[25,35]]);
 const absent=makeRunbook(layout,[{slot:"OTHER",session:"SHOW-A",hall:"HALL-B",from:100,to:126,firstTick:0,lastTick:23}],28,8192);
 assert.equal(absent.ready.length,0);
 assert.match(absent.held[0].reason,/venue/);
});

test("only held intervals can be labelled as an intermission",()=>{
 const layout=all([outage("OFF","SHOW-A","sound",25,10)]);
 const plans=[{name:"OK",from:25,to:29},{name:"DOUBLE",from:26,to:31},{name:"READY",from:33,to:39}];
 const actual=reserveBreaks(layout,"SHOW-A",29,plans,8192);
 assert.ok(actual.available);
 assert.deepEqual(actual.approved.map(row=>row.name),["OK"]);
 assert.match(actual.held[0].reason,/overlaps/);
 assert.match(actual.held[1].reason,/interrupt/);
 const invalid=reserveBreaks(layout,"SHOW-A",29,[{name:"LATE",from:120,to:130}],8192);
 assert.ok(invalid.available);
 assert.match(invalid.held[0].reason,/outside/);
});

test("change control identifies relevant line and exact transition interval",()=>{
 const state=all([outage("OFF","SHOW-A","sound",25,10)]);
 const request={session:"SHOW-A",from:20,to:42,lines:["picture","sound"]};
 const result=observeChange(state,request,20,29,8192);
 assert.ok(result.observed);
 assert.equal(result.changed.length,1);
 assert.equal(result.changed[0].layer,"sound");
 assert.deepEqual([result.changed[0].tick,result.changed[0].until],[25,35]);
 const short=observeChange(state,request,20,29,result.physical-1);
 assert.ok(!short.observed);
 assert.match(short.reason,/allowance/);
});

test("confirmation for a complete independent lineup remains usable beside a short tail",()=>{
 const late=bytes([show("SHOW-B","HALL-B")]);
 const files=[...lineups(),{channel:"LATE",bytes:late.subarray(0,late.length-1)}];
 const byByte=collectLineup(files,1);
 const inBlocks=collectLineup(files,47);
 assert.deepEqual(byByte,inBlocks);
 assert.equal(byByte.issues.length,1);
 assert.equal(byByte.issues[0].channel,"LATE");
 assert.equal(byByte.issues[0].start,1);
 assert.equal(byByte.issues[0].end,late.length-1);
 const view=new Screening(byByte,30);
 const earlier=view.prepare("SHOW-A");
 const later=view.prepare("SHOW-B");
 assert.ok(earlier.available);
 assert.equal(earlier.fragments[0].state,"ready");
 assert.equal(later.available,false);
 const schedule=makeRunbook(byByte,[
  {slot:"OPEN-A",session:"SHOW-A",hall:"HALL-A",from:0,to:30,firstTick:0,lastTick:30},
  {slot:"OPEN-B",session:"SHOW-B",hall:"HALL-B",from:0,to:30,firstTick:0,lastTick:30},
 ],30,8192);
 assert.deepEqual(schedule.ready.map(row=>row.slot),["OPEN-A"]);
 assert.deepEqual(schedule.held.map(row=>row.slot),["OPEN-B"]);
 assert.equal(schedule.used,schedule.source.reduce((n,row)=>n+row.end-row.start,0));
});

test("removing a checked line channel does not turn an optional line into a blocker",()=>{
 const optional=lineups("SHOW-N",false,"HALL-C").filter(row=>row.channel!=="ASSISTANCE");
 const withAssist=optional.map(row=>row.channel==="SCHEDULE"?
  {...row,bytes:bytes([show("SHOW-N","HALL-C",true)])}:row);
 const noRequirement=new Screening(collectLineup(optional,3),17).prepare("SHOW-N");
 const required=new Screening(collectLineup(withAssist,19),17).prepare("SHOW-N");
 assert.ok(noRequirement.available&&required.available);
 assert.equal(noRequirement.fragments[0].state,"ready");
 assert.equal(required.fragments[0].state,"held");
 assert.deepEqual(required.required,["picture","sound","assist"]);
 assert.deepEqual(noRequirement.required,["picture","sound"]);
 assert.equal(required.fragments[0].channels.picture?.cue,"SCENE");
 assert.equal(required.fragments[0].channels.sound?.cue,"MUSIC");
 assert.equal(required.fragments[0].channels.assist,undefined);
});
