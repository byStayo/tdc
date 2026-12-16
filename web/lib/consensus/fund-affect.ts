import {createRequire} from "node:module";

// Diagnostic only. General affect is a different question from a call on an
// instrument. Never give the analyzer the author's label, ID or URL, or use
// sentiment as a fallback direction in the benchmark or the publisher.
export const AFFECT_METHOD="vader-sentiment-1.1.3-compound-005-v1";
type Analyzer={polarity_scores:(line:string)=>{compound:number}};
const loadAnalyzer=createRequire(import.meta.url);
let analyzer:Analyzer|null|undefined;
export type Affect="positive"|"negative"|"neutral";

export function fundAffect(text:string):Affect|null {
  if(text.length>3000) return "neutral"; // Abstain rather than score a prefix.
  const content=text.replace(/https?:\/\/\S+|[$@][A-Za-z0-9_.]+/gi," ").replace(/\s+/g," ").trim();
  if(!content || !/[a-z]/i.test(content)) return "neutral";
  if(analyzer===undefined) {
    try {
      analyzer=(loadAnalyzer("vader-sentiment") as {SentimentIntensityAnalyzer:Analyzer}).SentimentIntensityAnalyzer ?? null;
    } catch { analyzer=null; }
  }
  if(!analyzer) return null;
  try {
    const value=analyzer.polarity_scores(content).compound;
    if(!Number.isFinite(value) || Math.abs(value)>1) return null;
    return value>=0.05 ? "positive" : value<=-0.05 ? "negative" : "neutral";
  } catch { return null; }
}
