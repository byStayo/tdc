import { createHash } from "node:crypto";
import type { ResearchResponse } from "./contracts.ts";

// A short reading of a specific published article, separate from the signed
// data. Keep this server-side. Corrections and new editions must never inherit
// an older article's explanation. A change in the age warning is not an edit.
export type QuickRead = {
  title: string;
  emphasis: string;
  summary: string;
  change: {
    dates: [string, string];
    rows: [string, string, string][];
  };
  meaning: string;
  watch: string;
};

const editions = new Map<string, QuickRead>([
  // Market, December 12
  ["0d16ca75169ba2a5f452ac6a921c6eca4e36194c9e7bc451b8010765cc08076b", {
    title: "U.S. borrowing rates", emphasis: "fell",
    summary: "All three Treasury rates fell on Dec 11. The 10-year rate dropped the most, from 4.93% to 4.88%.",
    change: {dates:["Dec 10","Dec 11"], rows:[
      ["2 years","4.78%","4.74%"], ["10 years","4.93%","4.88%"], ["30 years","5.30%","5.26%"],
    ]},
    meaning: "These rates show what it costs the U.S. to borrow. That cost eased a little for both short and long loans.",
    watch: "The 2-year and 10-year rates moved almost in step. Will they start to move apart?",
  }],
  // SPY
  ["1c4e480a290d9f785bb796dd10d817f1b81fe38eeb92a5b3a3f6ca58c5935b77", {
    title: "S&P 500 traders held", emphasis: "63,230 more contracts",
    summary: "Nearly 2.16 million S&P 500 futures contracts were open on Dec 8. Leveraged funds still held more on the sell side, but the gap got smaller.",
    change: {dates:["Dec 1","Dec 8"], rows:[["Open contracts","2,093,279","2,156,509"]]},
    meaning: "More contracts were open. That tells us the market grew, but it can’t tell us which way prices will go.",
    watch: "Asset managers still held more on the buy side. Will that lead widen if the market grows again?",
  }],
  // QQQ
  ["2a31813d19f652e35df8d180da305ddc56a4e17870708e8f42e0cdea1b70eb53", {
    title: "Leveraged funds came", emphasis: "close to even",
    summary: "In Nasdaq-100 futures, these funds held 830 more contracts on the sell side than on the buy side on Dec 8. A week earlier the gap was 18,061.",
    change: {dates:["Dec 1","Dec 8"], rows:[["Extra contracts on the sell side","18,061","830"]]},
    meaning: "The gap closed as the market got smaller. Traders had 18,031 fewer contracts open in all.",
    watch: "Will leveraged funds move to the buy side? Will the total number of open contracts grow again?",
  }],
  // IWM
  ["d86e1175e1a32764ff983cfe84f6a0d85bee5e37e57ca0c2c935c88f715d33a5", {
    title: "Two groups moved", emphasis: "closer together",
    summary: "In Russell 2000 futures, asset managers held more on the buy side. Leveraged funds held more on the sell side. Both leads shrank in the week to Dec 8.",
    change: {dates:["Dec 1","Dec 8"], rows:[["Leveraged funds’ extra sell contracts","31,168","30,029"]]},
    meaning: "Asset managers also narrowed their gap, by 994 contracts. The two groups still sat on opposite sides.",
    watch: "The total fell from 452,051 open contracts to 446,281. Will either group take a larger position next?",
  }],
  // DIA
  ["d3e7945dc07a7b4f2c8a5b99d816191ce9bbd9d2b38f5f6b3268417ebf3a6012", {
    title: "Two groups leaned", emphasis: "further toward buying",
    summary: "In Dow futures, both asset managers and leveraged funds held more buy contracts than sell contracts. That gap grew in the week to Dec 8.",
    change: {dates:["Dec 1","Dec 8"], rows:[["Leveraged funds’ extra buy contracts","1,290","4,741"]]},
    meaning: "Dealers moved further the other way. They may hold those positions to reduce risk elsewhere.",
    watch: "The total rose to 89,052 open contracts. Will it keep growing as these groups add to their positions?",
  }],
  // TLT
  ["eefd73bc82f228cceae92567deb9e26041cca01ec09aa274450b629adaeff2cc", {
    title: "The 30-year Treasury rate", emphasis: "slipped",
    summary: "The rate fell from 5.30% to 5.26% on Dec 11. Three days earlier, two groups of bond traders had moved further apart.",
    change: {dates:["Dec 1","Dec 8"], rows:[["Leveraged funds’ extra sell contracts","102,561","127,194"]]},
    meaning: "Asset managers leaned further toward buying. Both groups reported their positions before the rate fell.",
    watch: "Did the groups keep moving apart after the rate fell? The next futures report can help answer that.",
  }],
]);

export function quickRead(brief: ResearchResponse | null) {
  if (!brief?.data || !brief.createdAt || !brief.sources?.length) return null;
  const { scope, symbol, createdAt, data, sources } = brief;
  const key = createHash("sha256").update(JSON.stringify([scope, symbol, createdAt, data, sources])).digest("hex");
  return editions.get(key) ?? null;
}
