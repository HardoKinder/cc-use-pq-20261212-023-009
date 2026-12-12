import {manifest,readLineup,readLocal} from "./playlist/intake.js";
import {number} from "./playlist/sequence.js";
import {line} from "./playlist/events.js";
import {makeRunbook} from "./switchboard/runbook.js";
import {reserveBreaks} from "./switchboard/intermission.js";
import {observeChange} from "./screen/change-control.js";
import {ReviewError,screenCommands} from "./screen/commands.js";
import {channelInventory,analyzeCueReferences} from "./playlist/provenance.js";
import {partitions} from "./playlist/comparison.js";
import {duplicateCheck,formatHandset} from "./switchboard/handset.js";
import {acceptVenue,refreshHandset,sendToVenues} from "./switchboard/transport.js";
import {listArchive,loadHandset,saveHandset} from "./switchboard/archive.js";

async function json(path:string,limit:number){
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(await readLocal(path,limit))) as unknown;
}
function amount(raw:string|undefined,max:number,field:string){
 return number(raw&&/^\d+$/.test(raw)?Number(raw):null,0,max,field);
}
function minute(raw:string|undefined){return amount(raw,4_000_000_000,"observation minute");}
const mat=2*1024*1024;
async function run([operation,path,...args]:string[]){
 if(!operation||!path)throw new ReviewError("supply a command and a local file");
 const [chunk,a,b,c,d,e,f]=args;
 if(operation==="open" && args.length===0)return (await loadHandset(path)).verified;
 if(operation==="venue" && args.length===1)return acceptVenue(await json(path,14*1024*1024),chunk);
 if(operation==="archives" && args.length===1){
  const list=await json(path,64*1024);
  if(!Array.isArray(list)||list.some(item=>typeof item!=="string"||!item))throw new TypeError("archive list must contain local file names");
  return listArchive(list,chunk,250);
 }
 if(operation==="partition" && args.length===2)return partitions([{channel:chunk,bytes:await readLocal(path,18*1024*1024)}],
  a.split(",").map(value=>amount(value,65536,"partition size")));
 const {target,read}=await readLineup(await manifest(path),amount(chunk,65536,"input partition size"));
 const count=args.length-1;
 switch(operation){
  case "channel":
   if(count===2)return channelInventory(target,a,amount(b,480,"channel issue limit"));
   break;
  case "reference":
   if(count===3)return analyzeCueReferences(target,a,minute(b),amount(c,mat,"reference capacity"),read);
   break;
  case "intermissions":
   if(count===4)return reserveBreaks(target,a,minute(b),await json(c,192*1024),amount(d,mat,"break review allowance"));
   break;
  case "runbook":
   if(count===3)return makeRunbook(target,await json(a,192*1024),minute(b),amount(c,3*mat,"runbook limit"));
   break;
  case "observe-change":
   if(count===4)return observeChange(target,await json(a,192*1024),minute(b),minute(c),amount(d,mat,"change evidence"));
   break;
  case "send":
   if(count===3)return sendToVenues(target,await json(a,192*1024),minute(b),amount(c,4*mat,"venue package budget"),read);
   break;
  case "audit":
   if(count===1)return duplicateCheck((await loadHandset(a)).payload,read);
   break;
  case "refresh":
   if(count===3)return refreshHandset((await loadHandset(a)).payload,target,minute(b),amount(c,mat,"new receipt budget"),read);
   break;
  case "issue":
   if(count===5||count===6){
    const receipt=await formatHandset(target,{session:a,through:minute(b),from:minute(c),to:minute(d),
      max:amount(e,mat,"receipt capacity")},read);
    return receipt.issued&&f?saveHandset(f,receipt.packet):receipt;
   }
   break;
  default:return screenCommands(operation,target,args.slice(1),minute,amount,line,filename=>json(filename,192*1024));
 }
 throw new ReviewError("argument count does not match cinema operation");
}

try{process.stdout.write(JSON.stringify(await run(process.argv.slice(2)))+"\n");}
catch(error){
 process.stderr.write((error instanceof Error?error.message:"screening request failed")+"\n");
 process.exitCode=1;
}
