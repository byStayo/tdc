import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

/** Only display an offline comparison after the exact independent replay.
 * A missing installation differs from a partial or edited packet. */
export async function privateStudyPacket<T extends object>(folder:string,pins:Record<string,string>,primary="comparison.json"):
    Promise<T | "review" | null> {
  try {
    try { if(!(await lstat(folder)).isDirectory())return "review"; }
    catch (error) { if ((error as NodeJS.ErrnoException).code==="ENOENT") return null; throw error; }
    let result:T|"review"="review";
    for(const [name,expected] of Object.entries(pins)){
      const path=join(folder,name);
      const stat=await lstat(path);
      if(!stat.isFile()||(stat.mode&0o077)||!stat.size||stat.size>4_000_000||
         (process.getuid && stat.uid!==process.getuid()))return "review";
      const data=await readFile(path);
      if(createHash("sha256").update(data).digest("hex")!==expected)return "review";
      if(name===primary)result=JSON.parse(data.toString("utf8")) as T;
    }
    return result;
  } catch {return "review";}
}
