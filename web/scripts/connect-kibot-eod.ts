import {fileURLToPath} from "node:url";
import {kibotPrimaryPolicy} from "../lib/consensus/kibot-eod-primary.ts";
import {connectKibotOwner,kibotChoiceSummary} from "../lib/consensus/kibot-owner.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const args=process.argv.slice(2);
if(args.length===1 && args[0]==="--status"){
  const policy=await kibotPrimaryPolicy(root);
  console.log(JSON.stringify({...kibotChoiceSummary(policy,new Date().toISOString()),accessChecked:false,priceRequests:0}));
}else if(args.length===1 && args[0]==="--connect" && process.platform==="darwin" &&
    process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY){
  console.log("For an existing, owner-activated Kibot EOD subscription only. This setup cannot make a purchase.");
  console.log("It verifies package access for SPY, QQQ, IWM, DIA and TLT and selects it for future ordinary daily opens.");
  console.log("Both inputs go directly to Keychain. Cancel now with Control-C to leave your selection unchanged.");
  try {
    const summary=await connectKibotOwner(root);
    console.log("Selected for future ordinary daily sessions. The next reviewed opening is "+(summary.nextOpening??"outside the calendar")+".");
    console.log("No price request was made. Paid bars still need independent checks after each close.");
  }catch(error){
    // Only replay fixed, known setup messages. Keep native errors and URLs private.
    const safe=new Set(["Publication lock is busy","An existing subscriber configuration takes precedence. Nothing was replaced.",
      "An existing Kibot selection needs its original settings.","Kibot storage must be an owner-only directory.",
      "Keychain did not save the new item.","Check the newly created items in Keychain Access.",
      "Kibot did not verify an active purchased data package for the supplied account.",
      "Kibot did not confirm a paid package covering all five ETFs"]);
    console.error(error instanceof Error && safe.has(error.message)?error.message:
      "Could not verify the complete selection. Check Keychain, the subscription and the private publisher status.");
    process.exitCode=2;
  }
}else{
  console.error("Use --status for the saved choice or open the setup in Terminal on the publisher Mac.");
  process.exitCode=2;
}
