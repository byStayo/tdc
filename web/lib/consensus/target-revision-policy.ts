import { PREMARKET_STUDY_POLICY as prior } from "./premarket-study-policy.ts";

export const TARGET_REVISION_POLICY = {
  method: "analyst-target-revision-vs-rating-gap-v1",
  implementationSha256: "0054d0ec2af4a815c7f0de6d50d1a87533e980428df3024536f2e0cb68f60003",
  modules: [
    "target-revision-input.ts", "target-revision-study.ts", "analyst-holdings.ts", "holding-target-source.ts",
    "issuer-analyst-source.ts", "issuer-analyst.ts", "etf-evidence.ts", "etf-evidence-reader.ts", "etf-evidence-source.ts",
    "regular-daily-delivery.ts", "secondary-study.ts", "secondary-study-model.ts", "learning.ts", "learning-audit.ts",
    "model.ts", "preopen-receipt.ts", "../../scripts/read-analyst-holdings.py", "../../scripts/collect-sec-etf-flows.py"
  ],
  instruments: ["SPY", "QQQ", "IWM", "DIA"],
  family: "analysts",
  target: "Binary ETF total return strictly above zero from the regular open to close on the same ordinary 390-minute day. Zero is down.",
  question: "Do five-session changes in mean analyst price targets add information beyond each equity ETF's rating distance from its peers?",
  control: "Signed distance in points between the rating interval for the fund and the peer median interval as published that morning. Overlap is zero. All four peers required.",
  candidate: "Prior trading day against five sessions earlier. Higher minus lower as a percentage of unchanged-headcount stocks with three or more analysts, rounded as issued. Require at least three of five. Retain ties and every eligible distance, including overlaps. SPY and QQQ share AAPL AMD MSFT NVDA QCOM. IWM uses TWST TXG UMBF BTSG GKOS. DIA uses GS CAT MSFT UNH AMGN. Verify the two holding samples against the original SEC filing available at the cutoff.",
  enrollment: "Register before every issuer's most recent observation and before the new rating ranges. Read the original analyst histories, rating files and directories. Require the issued edition and public confirmation on the same morning before the open. Use only the final pre-open issue and one target per ETF and day. Never replace the peer test. The two funds using the shared technology sample are separate comparisons with correlated evidence.",
  custody: "First eligible native equity settlement from FirstRate or licensed MarketParquet or subscriber Kibot. Recheck the archive and inputs and protect existing core reservations through first settlement. Exclude manual labels, guest prices and later replays.",
  partition: prior.partition, model: prior.model,
  rights: "Private diagnostic only. Sections 3.1, 4.2(c), 6 and 10.5(c) of the SentiSense API terms. Never publish provider records, model weights, daily probabilities or test labels.",
  sources: ["https://sentisense.ai/docs/api/analyst-ratings/", "https://sentisense.ai/agreement/api-terms/", "https://www.sec.gov/files/company_tickers_exchange.json"],
  inference: "One test per fund against three baselines. Positive coefficient and every Brier gain strictly above 0.01 with a positive paired bootstrap 95% lower bound. Compare one-sided p to 0.01 divided by 315, allowing for these four comparisons alongside 101 existing ones. No interim test inspection, selection across studies, automatic promotion, new vote, or change to production error budgets.",
  train: 300, validation: 100, test: 100, alpha: 0.01 / (105 * 3)
} as const;
export const TARGET_REVISION_SHA = "2422821c7bfb8595cee176a18413897b2608654620aa32db3e024d1aab8262d5";
