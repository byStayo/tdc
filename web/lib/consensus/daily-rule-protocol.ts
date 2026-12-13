import {treasuryTerms} from "./treasury-savings-point.ts";
import {FOREIGN_DURATION_TERMS} from "./foreign-duration-point.ts";
import type {Family, Instrument} from "./types.ts";

export const equities = ["SPY","QQQ","IWM","DIA"] as const;
export const allFunds = [...equities,"TLT"] as const;
export type RuleFund = (typeof allFunds)[number];
const history = "https://getmarkethistory.com/docs/terms/";
const flows = "https://etfiq.com/license/";
const senti = "https://sentisense.ai/agreement/api-terms/";
const odds = "https://creativecommons.org/licenses/by/4.0/";
const institutionalWeek="At the first US opening of each week require a CFTC release since the last opening. ";
const taiwanTerms="https://data.gov.tw/en/license";
const institutionalDay=" At all other US openings use the completed Taiwan report dated that day, received after 18:00 Taipei. The calendar chooses the report. Never fill one from the other. ";
const equityFlow="Measure foreign and mainland institutions’ long less short traded lots on TAIFEX US index futures including the preceding overnight trades.";
const savings="Compare the Treasury cash issue price of new US savings securities to the prior five bank days’ median. Match each API value to Table IIIA in its dated statement. Use the reported whole millions. Exclude interest increments and redemptions. ";
const sec = "https://www.sec.gov/about/webmaster-frequently-asked-questions";
const statutory="Compare year-over-year net income in each listed operating company’s original 10-Q or 10-K filed after the prior open. Order by SHA-256 of the date, a pipe and the SEC issuer number. Screen up to 24 candidates. Require three comparable reporters. ";
const majorFunds=["SPY","QQQ","DIA"] as const;

// These are prospective, unapproved tests. They can never activate themselves.
// One MARKET hypothesis needs all four equity tests, with separate dates, fits,
// losses, and decisions per ETF. No average or pooled sample can qualify.
export const dailyRules = {
  "fund-session": {
    family:"technicals",scope:"fund",provider:"Market History",terms:history,
    input:"Direction of the previous full regular session, from the first regular open to the last regular close.",
  },
  "market-session": {
    family:"technicals",scope:"market",provider:"Market History",terms:history,
    input:"Sign of advancing less declining equity ETFs in the previous full regular session. Require all four.",
  },
  "fund-premarket": {
    family:"premarket",scope:"fund",provider:"Market History",terms:history,
    input:"Sign of the previous full session's return from its first to its last reported premarket trade at published precision. Require a complete 04:00–09:29 New York coverage map, no missing trades and at least two distinct active minutes. Retain actual endpoints.",
  },
  "market-premarket": {
    family:"premarket",scope:"market",provider:"Market History",terms:history,
    input:"Sign of advancing less declining equity ETFs based on first-to-last reported premarket trades for the preceding full session. Require all four independent 330-minute maps, no missing trades and at least two distinct active minutes per ETF. Retain actual endpoints.",
  },
  "fund-managers": {
    family:"institutions",scope:"equity",provider:"CFTC and TAIFEX",terms:"https://www.cftc.gov/WebPolicy/index.htm",additionalTerms:taiwanTerms,
    input:institutionalWeek+"Use the sign of the weekly change in net asset manager contracts as a share of open interest in the corresponding US index future."+institutionalDay+equityFlow+" Use the matching index sign for SPY, QQQ and DIA. For IWM test the balance of these three signs as broad large-cap context only. There is no Russell contract in this panel.",
  },
  "bond-managers": {
    family:"institutions",scope:"bond",provider:"CFTC and Taipei Exchange",terms:"https://www.cftc.gov/WebPolicy/index.htm",additionalTerms:taiwanTerms,
    input:institutionalWeek+"Use the sign of the weekly change in asset managers’ net Treasury bond futures contracts as a share of open interest. Use only the Treasury bond contract 020601."+institutionalDay+"Use the sign of dealers’ net proprietary share purchases excluding hedges in Yuanta 00679B. This is a different fund tracking TLT’s long Treasury benchmark.",
  },
  "market-managers": {
    family:"institutions",scope:"market",provider:"CFTC and TAIFEX",terms:"https://www.cftc.gov/WebPolicy/index.htm",additionalTerms:taiwanTerms,
    input:institutionalWeek+"Use the sign of strengthening less weakening asset manager positions as a share of open interest across four equity index futures."+institutionalDay+equityFlow+" Use the balance of the three signs for the S&P 500, Nasdaq-100 and Dow.",
  },
  "bond-growth-revisions": {
    family:"analysts",scope:"bond",provider:"SentiSense",terms:senti,
    input:"Test whether cuts to corporate growth targets precede stronger long Treasury returns. Use the sign of lower less higher mean targets for Apple, AMD, Microsoft, NVIDIA and Qualcomm over five sessions. Require at least three companies with stable analyst counts in snapshots ending on the prior trading date. This is a cross-asset test of company revisions. The analysts have made no TLT forecast.",
  },
  "bond-repo-use": {
    family:"liquidity",scope:"bond",provider:"New York Fed",terms:"https://www.newyorkfed.org/privacy/termsofuse",
    input:"Test whether a higher accepted amount per counterparty in the prior overnight Treasury reverse repo operation precedes a weaker TLT session. Use the negative sign of the change between two regular operations rounded to the nearest $1,000. Exclude small-value exercises.",
  },
  "bond-currency": {
    family:"fx",scope:"bond",provider:"ECB and Market History",terms:"https://www.ecb.europa.eu/services/using-our-site/disclaimer/html/index.en.html",
    input:"Sign of the median unhedged currency effect across seven ECB fixes, rounded to 0.001 percentage point. Require the two preceding full sessions, matched fixes, a verified Nasdaq closing return, iShares distributions and the original Market History and ECB records.",
  },
  "bond-duration": {
    family:"international",scope:"bond",provider:"Deutsche Bundesbank",terms:FOREIGN_DURATION_TERMS,
    input:"Negative sign of the equal-weighted change in 20- and 30-year German annual-coupon government yields. Both official dates must align with the preceding two full U.S. sessions. Compare with the TLT control only.",
  },
  "fund-taiwan": {
    family:"international",scope:"equity",provider:"Taiwan Stock Exchange",terms:"https://data.gov.tw/en/license",
    input:"Sign of the change in the last two TAIEX total-return closes. At the first observation of a month require the preceding monthly file and a matching daily table with the same level, signed change and rounded percentage. The Taiwan session must be on the U.S. target date and end before the witnessed U.S. open.",
  },
  "market-taiwan": {
    family:"international",scope:"market",provider:"Taiwan Stock Exchange",terms:"https://data.gov.tw/en/license",
    input:"Sign of the target date's completed TAIEX total-return change. On the first observation of a month, verify the prior month’s last close against the new level, signed change and rounded percentage in the daily report. Compare to the U.S. equity-market balance across each of four funds. Never a Treasury-bond indicator.",
  },
  "fund-creation": {
    family:"capital",scope:"fund",provider:"ETFIQ",terms:flows,
    input:"Sign of ETFIQ net creations in dollars exactly two exchange sessions before the forecast. Require a full count day, the NAV from the session immediately before it, a matched issuer-specific computed history and first peer receipt at or after the intervening close. No variable lag.",
  },
  "market-creation": {
    family:"capital",scope:"market",provider:"ETFIQ",terms:flows,
    input:"Sign of the number of equity funds with creations less those with redemptions exactly two exchange sessions before the forecast. Require all four matched histories on the same full count day and source, the preceding session’s NAV and first peer receipts at or after the intervening close. No variable lag.",
  },
  "fund-turnover": {
    family:"options",scope:"fund",provider:"SentiSense",terms:senti,
    input:"Sign of three minus the prior-session quintile of put share of volume less put share of outstanding contracts. A verified middle quintile is neutral. Five original histories required. This measures turnover only.",
  },
  "market-turnover": {
    family:"options",scope:"market",provider:"SentiSense",terms:senti,
    input:"Sign of the number of equity ETFs in quintiles 1 to 2 less those in 4 to 5 for put share of volume less put share of outstanding contracts. Same prior session and same verified five-fund packet required.",
  },
  "fund-tone": {
    family:"news",scope:"fund",provider:"SentiSense",terms:senti,
    input:"Sign of five-session equal-publisher news tone through the prior session. At least six included articles from three sites across three dates. Reproduce every included site-day from its dated private receipt.",
  },
  "market-tone": {
    family:"news",scope:"market",provider:"SentiSense",terms:senti,
    input:"Sign of positive less negative five-session news readings across the four equity ETFs. Require all four matched windows, equal publisher weights within each fund and the posted coverage floors. Fund matches may overlap.",
  },
  "fund-ratings": {
    family:"analysts",scope:"equity",provider:"SentiSense",terms:senti,
    input:"Sign only for a fund's score interval strictly above or below the median interval of its three peers. Require all four portfolio comparisons calculated on the same New York morning. No TLT or market proxy.",
  },
  "market-targets": {
    family:"analysts",scope:"market",provider:"SentiSense",terms:senti,
    input:"Sign of the count of higher less lower mean analyst price targets across Apple, AMD, Microsoft, NVIDIA and Qualcomm over five exchange sessions. At least three qualifying firms, stable analyst counts and the exact prior session required. A five-company sample only.",
  },
  "fund-fed": {
    family:"events",scope:"fund",provider:"Prediction Markets Picks",terms:odds,
    input:"Sign of the prior session change in the probabilities of a quarter-point cut less hike in 0.0001 percentage-point units. Require both sides and hold, two completed dates, the same next Fed meeting and original calendar. Do not normalize.",
  },
  "market-fed": {
    family:"events",scope:"market",provider:"Prediction Markets Picks",terms:odds,
    input:"Sign of the prior session change in the Fed cut-minus-hike spread. Same quarter-point choices, hold and exact Fed calendar on two completed quote dates. No normalization or substitute meeting.",
  },
  "fund-savings": {
    family:"retail",scope:"equity",provider:"US Treasury",terms:treasuryTerms,
    input:savings+"Test whether greater purchases of this retail savings product precede a weaker equity session.",
  },
  "market-savings": {
    family:"retail",scope:"market",provider:"US Treasury",terms:treasuryTerms,
    input:savings+"Test whether greater purchases precede a weaker session in each equity ETF.",
  },
  "bond-savings": {
    family:"retail",scope:"bond",provider:"US Treasury",terms:treasuryTerms,
    input:savings+"Test whether greater purchases precede a stronger long Treasury session.",
  },
  "iwm-statements": {
    family:"earnings",scope:"small-cap",provider:"SEC EDGAR",terms:sec,
    input:"Compare IWM holdings with higher versus lower year-over-year net income. Use the latest reported equity holdings and verify each exact class on a pre-existing Schedule 13G. Screen up to 24 filing candidates by portfolio weight. Require at least three original reports accepted after the prior open. Match quarters within a 10-Q and full years within a 10-K. Never use the separate earnings-announcement reading.",
  },
  "fund-statements": {
    family:"earnings",scope:"large-cap",provider:"SEC EDGAR",terms:sec,
    input:statutory+"Test the sign of higher less lower profit counts as a broad market measure for this ETF.",
  },
  "market-statements": {
    family:"earnings",scope:"market",provider:"SEC EDGAR",terms:sec,
    input:statutory+"Test the sign of higher less lower profit counts against each equity ETF.",
  },
  "bond-statements": {
    family:"earnings",scope:"bond",provider:"SEC EDGAR",terms:sec,
    input:statutory+"Test whether stronger corporate profits precede a weaker long Treasury session. Use lower less higher counts. This measures company profits, separate from TLT income.",
  },
} as const satisfies Record<string,{family:Family;scope:"market"|"fund"|"equity"|"large-cap"|"small-cap"|"bond";provider:string;terms:string;additionalTerms?:string;input:string}>;
export type DailyRule=keyof typeof dailyRules;
export const dailyRuleIds=Object.keys(dailyRules) as DailyRule[];
export function ruleFunds(rule:DailyRule):readonly RuleFund[] {
  switch(dailyRules[rule].scope) {
    case "fund":return allFunds;
    case "bond":return ["TLT"];
    case "large-cap":return majorFunds;
    case "small-cap":return ["IWM"];
    default:return equities;
  }
}
export function ruleInstrument(rule:DailyRule,fund:RuleFund):Instrument {
  if (!ruleFunds(rule).includes(fund)) throw Error("Rule does not address this fund");
  return dailyRules[rule].scope==="market"?"MARKET":fund;
}

const implementationSha256="ae9d60669a61417ed0d1b49a0274651e4f666d738bd334940256243c0c48e8ff";
export function dailyTrialPolicy(rule:DailyRule) {
  return {
    method:"daily-prior-"+rule+"-v1",implementationSha256,rule,...dailyRules[rule],instruments:ruleFunds(rule),
    purpose:"One new forward test for a deterministic signed daily contribution. A passing result may go to editorial review. No automatic activation, trading, model export or reuse of private-study inferences.",
    source:"Exact as-issued signal, hash, source attribution and immutable private original, verified at enrollment and first native settlement. New daily endpoint or periodic publication and evidence availability must postdate registration. Reject imputation, alternative feeds, stale or unscoped evidence. Preserve genuine ties.",
    target:"Next full regular ETF close above its same-day open. First verified production settlement only. Never read an ineligible outcome or a core reservation made through the first settlement. Recheck the public archive, its original morning receipt and the outcome engine at review. An equity-market rule must pass for each of four equity funds independently. No TLT label for a market rule.",
    witness:"Last public pre-open issue available for the target session, confirmed on the same New York morning before the bell. Exclude early closes, the following session, stale evidence, duplicate releases, late corrections and any prior core conflict.",
    control:"The unmodified rules 2.0 daily balance computed on the as-issued inputs for the scope being tested. Require its eligible, non-FRED inputs. The signed candidate is the only added feature. No existing daily vote for its family. No sign search.",
    phase:"One ordered 300/100/100 split per rule and fund. Freeze training before validation intake, fit and freeze validation before test. Predict and seal each test before the open. Require disjoint test windows, immutable identity and receipt chain. No reset or second attempt.",
    learner:"Standardized logistic regression on training only. 600 steps with penalties 0.01, 0.1, 1, 10. Select lowest validation Brier with first tie. Positive coefficient only. Compare to matched control alone, training rate and 50/50.",
    decision:"Require each improvement over 0.01 Brier, each paired block-bootstrap 95% lower bound above zero and each one-sided p at most 0.01/(15*9*3). Reserve all 15 families by five ETF and four equity-market comparisons. One attempt per slot. No alpha borrowed from core or from an earlier test. Require human rights and methodology review after the complete result and a new engine release. Never apply retrospectively.",
    train:300,validation:100,test:100,alpha:0.01/(15*9*3),
  } as const;
}

// Computed from the complete policy including the control and correction budget.
export const dailyRuleHashes:Record<DailyRule,string>={
  "fund-session":"ac6c9de9648222c3faaa624e3b4f24477ee25e290b8cda08ead78b288d12196f",
  "market-session":"62dbd11ffa2e71af640d5cde4ca9b99cf785a50e4ed1b70d798e0c9e5f19902f",
  "fund-premarket":"2e1863db3b6937fbd57dbc9eea4c4f941d3071b5d756ce7581db69f26cb5498c",
  "market-premarket":"4d313053bd99b5270440c65df03caf548456432f9ebcb2978738fab21e96c0bf",
  "fund-managers":"485f0007dba5548bdd264db0aed8617ff49dce34f0945670e1b1b96e87c4510c",
  "bond-managers":"fcaee6da83fb67e3642929e6451f0f92bc2729c3cdda3e234f9bae04bd54bc98",
  "market-managers":"f3adbfdc29229f1a8d155e194788fd7dd4bbeadd37ac312e8eac5e717f737995",
  "bond-growth-revisions":"d8f9a323943da6669fbb9195358c066dedeef76f8dc617b3eca7e25ccfe0fa54",
  "bond-repo-use":"d2d7d3f0fd9687c8d66dc9377a40dee31920d49faaa8bad6897c73394c9bb50a",
  "bond-currency":"51a5565b8a4fefbcfbee14a3a25e7c4c63dc587137b6010a9f45645ce86d7e51",
  "bond-duration":"bb3f6ab9f255273d788743b5ea40b42a85614ea517795b79661f2c82f2076256",
  "fund-taiwan":"3fc8a03170e115c660a5183b6b696c54d966d55b3268272b87f25143d77d98dd",
  "market-taiwan":"25cbfa2e63b8508c65dabb1fe57a5c4711391664077b8c6f17fdceae94c701b3",
  "fund-creation":"b14b1680d939f005993d20c8d5d31a3cf975a7d258932bf9cbc87f23559248eb",
  "market-creation":"36e1f298b3e2a4efa05ca5897a6d4e37f06aed1b2f17df67abace693da87770b",
  "fund-turnover":"c29037b05381fe0d35f476ba05dd0301799da463308eb3925e2df9b57272c312",
  "market-turnover":"5af7fd53a8014bc26e0be91f3173aa2fa22eba3dc10c2107390a3b7c13f317eb",
  "fund-tone":"248651080332c13b2834d4de6577d0ddaea27f04a721e1aeac9010f6e36ba6d6",
  "market-tone":"d3f3c9b52a31975be02d62fd2a5cf0ef0666604f6848356a0d4618dcb64dfaa6",
  "fund-ratings":"18bd91780a03bb3c381827d11b8dcb7ed362c8fc693032a2537dd60684e0cbc6",
  "market-targets":"e0cafc2ab336642617ed043906bd77c6bab8afdc30d67ba86dc05cd2b7341d4c",
  "fund-fed":"8bb4d64b1146ef93a81d3a3abaa7b5a36bb7ca645b43508b248080e2166423d6",
  "market-fed":"c03078bfd56cef13ee02924c6242386ddfad84061d110f9fa1aef50477eeffa9",
  "fund-savings":"97973dbf7c307a1bcf6c7006ebb3cdd1502317689299317fe9abe5a324ab041b",
  "market-savings":"802540843f5c2997f553bb203ab02ccb085ca5e60594f5ce4bb5d792adc23396",
  "bond-savings":"c93f2ac9bf82a997a948755fde4a5649189c3cf948fb42ff48fb5ecaa4747fd4",
  "iwm-statements":"eab9b3d44f0b71f7c48e9f912e77bd11047419122e610b0d01030feef35ceb5e",
  "fund-statements":"9197aca8dbd74dc94ef9aa9ed22831f236225b25b066d84014e476f69b7bb6e8",
  "market-statements":"91b4457215298a316b384fe7afd99ff4aa19ac2952e1c441aa0c90babdb45c42",
  "bond-statements":"244787a38967b50ce3c984d41b67dabf106571ce989aed5ec54d184829449869",
};
