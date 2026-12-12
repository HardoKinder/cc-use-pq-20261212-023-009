import type {Lineup} from "../playlist/intake.js";
import type {Layer} from "../playlist/events.js";
import {Screening} from "./availability.js";
import {focus,missingFeed,reviewAll,sourceForLayer} from "./inspection.js";
import {showBlocking,compareSession} from "./reconcile.js";
import {venueGrid,compareGrid} from "./hall-grid.js";
import {cueMatrix} from "./cue-matrix.js";
import {fallbackPlan} from "./fallback.js";
import {clipReview,coverageByLanguage,windowReport} from "./projections.js";

export class ReviewError extends Error{}
type Amount=(raw:string|undefined,max:number,field:string)=>number;
type Minute=(raw:string|undefined)=>number;

export async function screenCommands(
 command:string,
 lineup:Lineup,
 args:string[],
 minute:Minute,
 count:Amount,
 line:(raw:unknown)=>Layer,
 read:(path:string)=>Promise<unknown>,
){
 const [a,b,c,d]=args;
 switch(command){
  case "screen":
   if(args.length===2)return new Screening(lineup,minute(b)).prepare(a);
   break;
  case "shows":
   if(args.length===2)return reviewAll(lineup,minute(a),count(b,400,"show list size"));
   break;
  case "focus":
   if(args.length===4)return focus(lineup,a,minute(b),minute(c),minute(d));
   break;
  case "blockers":
   if(args.length===3)return showBlocking(lineup,a,minute(b),count(c,380,"blocking points shown"));
   break;
  case "cue-matrix":
   if(args.length===3)return cueMatrix(lineup,a,minute(b),count(c,350,"matrix limit"));
   break;
  case "line":
   if(args.length===4)return sourceForLayer(lineup,a,line(b),minute(c),count(d,450,"cue detail size"));
   break;
  case "missing":
   if(args.length===3)return missingFeed(lineup,a,minute(b),c);
   break;
  case "compare":
   if(args.length===4)return compareSession(lineup,a,minute(b),minute(c),count(d,450,"cue changes shown"));
   break;
  case "grid":
   if(args.length===3)return venueGrid(lineup,await read(a),minute(b),count(c,8*1024*1024,"grid allowance"));
   break;
  case "compare-grid":
   if(args.length===4)return compareGrid(lineup,await read(a),minute(b),minute(c),count(d,8*1024*1024,"grid allowance"));
   break;
  case "projection-window":
   if(args.length===4)return windowReport(lineup,a,minute(b),minute(c),minute(d));
   break;
  case "language":
   if(args.length===3)return coverageByLanguage(lineup,a,minute(b),line(c));
   break;
  case "clips":
   if(args.length===4)return clipReview(lineup,a,minute(b),await read(c),count(d,4*1024*1024,"clip allowance"));
   break;
  case "fallback":
   if(args.length===3)return fallbackPlan(lineup,await read(a),minute(b),count(c,2*1024*1024,"fallback evidence allowance"));
 }
 throw new ReviewError("unknown operation or wrong cinema arguments");
}
