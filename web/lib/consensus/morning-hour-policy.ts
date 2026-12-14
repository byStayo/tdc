import { PREMARKET_STUDY_POLICY as prior } from "./premarket-study-policy.ts";

export const MORNING_HOUR_POLICY = {
  method: "same-morning-0600-continuation-v1",
  implementationSha256: "9dae4d03e7d729c16627a7296121a29635f4fda04420447b804406e04fc010c8",
  modules: ["morning-hour-study", "morning-hour-input", "morning-tape", "morning-tape-bars", "morning-tape-source", "free-regular-daily", "regular-daily-delivery", "secondary-study", "secondary-study-model", "learning", "learning-audit", "model", "preopen-receipt"],
  instruments: ["SPY", "QQQ", "IWM", "DIA", "TLT"],
  family: "premarket",
  target: "Same ETF and same day as the candidate window, ordinary 390-minute session, binary regular open-to-close total return strictly positive. Zero is down.",
  question: "Does each ETF's move between 06:00 and 07:00 Eastern improve an open-to-close prediction beyond its initial gap from the previous regular close?",
  control: "Signed change from the verified prior regular close to the first trade in the 04:00–04:14 quarter, in percentage points rounded to one decimal exactly as issued. A tie is zero.",
  candidate: "For the same fund and day, signed percent change from the first 06:00–06:14 trade to the final 06:45–06:59 trade, in whole basis points using Number.toFixed(0). All four quarter-hours need trades. Require an exact 04:00–07:00 original replay at both chart resolutions. No extended hours after 07:00, revised files, forward fills or inferred trades.",
  enrollment: "The study registration must precede the first minute of the candidate window, 06:00 New York. Require the original dated SentiSense charts, prior Market History regular close and published shortened statistics. A new same-day public edition must be verified and the comparison recorded before the regular open. Use the final qualifying public edition only, once per ordinary 390-minute session and ETF.",
  rights: "Private comparison only under SentiSense API sections 3.1 and 4.2(c) and Market History terms. No distribution of charts, model weights, per-day probabilities, labels or fitted output.",
  sources: ["https://sentisense.ai/docs/api/stocks/#get-chart", "https://sentisense.ai/agreement/api-terms/", "https://getmarkethistory.com/docs/terms/"],
  custody: prior.custody + " Protect existing core reservations through first settlement. Recheck the witnessed issue at review.",
  partition: prior.partition, model: prior.model,
  inference: prior.inference + " A separate diagnostic only. No combination or selection with the previous-session study or the daily voting rules. A favourable result requires independent confirmation.",
  train: 300, validation: 100, test: 100, alpha: 0.01 / (5 * 3)
} as const;
export const MORNING_HOUR_SHA = "39510e489d098c40a114188f342a0b19d78780be2a53a5e4ac685be99b2bf839";
