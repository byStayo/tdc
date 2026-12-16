/** Fixed before reading the target changes. Never backfill a nonresponding
 * company by picking a different stock after seeing the target histories. */
export const samples = {
  IWM:[
    ["TWST",1581280,"US90184D1000"],["TXG",1770787,"US88025U1097"],
    ["UMBF",101382,"US9027881088"],["BTSG",1865782,"US10950A1060"],["GKOS",1192448,"US3773221029"],
  ],
  DIA:[
    ["GS",886982,"US38141G1040"],["CAT",18230,"US1491231015"],["MSFT",789019,"US5949181045"],
    ["UNH",731766,"US91324P1021"],["AMGN",318154,"US0311621009"],
  ],
} as const;
export const sampleFunds=["IWM","DIA"] as const;
export type SampleFund=typeof sampleFunds[number];
export type SampleCompany=typeof samples[SampleFund][number][0];
export const sampleId=(fund:SampleFund)=>"issuer-target-changes-"+fund.toLowerCase();
export const sampleFund=(id:string)=>sampleFunds.find(f=>sampleId(f)===id);
export const sampleCompany=(name:string)=>sampleFunds.some(f=>samples[f].some(([ticker])=>name===ticker));
export const maxHoldingAge=155;
