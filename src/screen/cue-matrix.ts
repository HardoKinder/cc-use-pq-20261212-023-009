import {key,number} from "../playlist/sequence.js";
import {layers,type Layer} from "../playlist/events.js";
import {uniqueEvidence,type Evidence,type Lineup} from "../playlist/intake.js";
import {Screening} from "./availability.js";

type Statistics={line:Layer;confirmed:number;missing:number;blocked:number;proof:Evidence[]};
export function cueMatrix(lineup:Lineup,id:string,cutoff:number,maximum:number){
 key(id);
 number(maximum,1,350,"matrix display size");
 const checked=new Screening(lineup,cutoff).prepare(id);
 if(!checked.available)return checked;
 const counts=new Map<Layer,Statistics>(layers.map(line=>[line,{line,confirmed:0,missing:0,blocked:0,proof:[]}]));
 for(const item of checked.fragments){
  const duration=item.end-item.start;
  for(const [line,cell] of counts){
   const match=item.channels[line];
   if(!match){
    cell.missing+=duration;
    continue;
   }
   cell.confirmed+=duration;
   if(item.state==="held")cell.blocked+=duration;
   cell.proof.push(...match.proof);
  }
 }
 const ranges=[...counts.values()].map(({proof,...entry})=>{
  const items=uniqueEvidence(proof);
  return {...entry,material:items.reduce((sum,row)=>sum+row.end-row.start,0),
   available:items.slice(0,maximum),remaining:Math.max(0,items.length-maximum)};
 });
 return {available:true as const,id,cutoff,duration:checked.duration,required:checked.required,ranges,
  mixedHolds:checked.fragments.filter(item=>item.state==="held").length};
}
