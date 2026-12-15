import type { Instrument } from "./types.ts";

export const optionFilers = {
  EPI:{ cik:"0001081400", series:"S000080418", name:"ALLSPRING FUNDS TRUST", portfolio:"Allspring Managed Account CoreBuilder Shares Series EPI", scope:["QQQ","IWM","DIA"] },
  THRV:{ cik:"0002071107", series:"S000094663", name:"Thrive Series Trust", portfolio:"Prospera Income ETF", scope:["SPY","TLT"] },
} as const;
export type OptionFiler=keyof typeof optionFilers;
type Underlying = Exclude<Instrument,"MARKET">;
type LegSummary = { lines:number; basisPoints:number; finalExpiry:string };
type HoldingReport = { fund:OptionFiler; period:string; accession:string; filed:string; accepted:string;
  positions:Partial<Record<Underlying, LegSummary>> };
export type OptionDisclosures = HoldingReport[];
export const fundOrder=["EPI","THRV"] as const;
export const optionETFs=["SPY","QQQ","IWM","DIA","TLT"] as const;
export const sideLabel=(t:Underlying)=> t==="SPY" || t==="TLT" ? "Purchased puts" : "Written calls";

export function optionDocument(fund:OptionFiler,accession:string) {
  if (!/^\d{10}-\d{2}-\d{6}$/.test(accession)) throw Error("Unrecognized N-PORT accession");
  return "https://www.sec.gov/Archives/edgar/data/"+Number(optionFilers[fund].cik)+"/"+accession.replaceAll("-","")+"/";
}
export const optionCover=(fund:OptionFiler,accession:string)=>optionDocument(fund,accession)+accession+"-index.htm";

export const renderedOptions = (r:HoldingReport) =>
  optionDocument(r.fund, r.accession)+"xslFormNPORT-P_X01/primary_doc.xml";

export function optionPair(records:OptionDisclosures,ticker:Underlying) {
  const first = ticker==="SPY" || ticker==="TLT" ? 2 : 0;
  return [records[first].positions[ticker]!, records[first+1].positions[ticker]!] as const;
}
