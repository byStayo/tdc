import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
import {joltsIndex,joltsLinks,storedJolts} from "../lib/consensus/jolts-originals.ts";
import {readResearchReceipt} from "../lib/consensus/research-price-capture.ts";
import {acquirePublicationLock,finishPublicationLock} from "../lib/publication-lock.ts";

const root=fileURLToPath(new URL("../",import.meta.url));
const folder=join(root,".consensus/private-jolts-iwm");
const collect=process.argv[2]==="--collect";
if(process.argv.length!==(collect?3:2))throw Error("Usage: collect-jolts-originals.ts [--collect]");
const method="7a6d4786a21e4e739205d71b1cc96ccca6479b9ef175c2f212ef53c8203d0760";
const release=await acquirePublicationLock(root,"jolts-historical-releases");
let failure;
try{
  if(createHash("sha256").update(await readFile(join(root,"scripts/jolts-iwm-policy.json"))).digest("hex")!==method)
    throw Error("The reviewed JOLTS comparison changed");
  const catalog=await storedJolts(folder,"index",joltsIndex);
  if(catalog.sha256!=="cea5bca795c1522de44bfa2e8eba0d322ac85d2a49e44ba86b223f84da009e35")
    throw Error("Check the original JOLTS index against the study");
  const links=joltsLinks(catalog.body).filter(l=>l.day>="2008-01-01" && l.day<"2022-01-01");
  if(links.length!==168)throw Error("Incomplete JOLTS date inventory");
  const originals=join(folder,"originals");
  let requested=0,verified=0;
  for(const link of links){
    if(collect && !await readResearchReceipt(join(originals,link.day+".json"))){
      if(requested)await wait(1250);
      requested++;
    }
    const record=await storedJolts(originals,link.day,link.url,collect);
    if(record.retrievedAt<=link.day || !/Job\s+Openings\s+and\s+Labor\s+Turnover/i.test(record.body))
      throw Error("Unrecognized original JOLTS release on "+link.day);
    verified++;
    if(verified%24===0)console.log(verified,"verified originals through",link.day);
  }
  console.log(JSON.stringify({verified,requested,labels:0}));
}catch(error){failure={error};throw error;}
finally{await finishPublicationLock(release,failure);}
