// Q1 to Q3 survey facts, announcement exhibits and dated positions. New issues replay the originals.
export const EPS_REVIEWED = "2026-12-15T08:59:36.000Z";
export const EPS_FACTS = {
  "quarters": [
    {
      "periodEnd": "2026-03-31",
      "estimateDate": "2026-04-17",
      "survey": "https://ir.tesla.com/press-release/earnings-consensus-first-quarter-2026",
      "announced": "2026-04-22",
      "exhibit": "https://www.sec.gov/Archives/edgar/data/1318605/000162828026026551/exhibit991.htm",
      "gaap": {
        "meanCents": 16,
        "inputs": 20,
        "actualCents": 13
      },
      "nonGaap": {
        "meanCents": 33,
        "inputs": 19,
        "actualCents": 41
      }
    },
    {
      "periodEnd": "2026-06-30",
      "estimateDate": "2026-07-17",
      "survey": "https://ir.tesla.com/press-release/earnings-consensus-second-quarter-2026",
      "announced": "2026-07-22",
      "exhibit": "https://www.sec.gov/Archives/edgar/data/1318605/000162828026049213/exhibit991.htm",
      "gaap": {
        "meanCents": 36,
        "inputs": 23,
        "actualCents": 32
      },
      "nonGaap": {
        "meanCents": 55,
        "inputs": 21,
        "actualCents": 33
      }
    },
    {
      "periodEnd": "2026-09-30",
      "estimateDate": "2026-10-19",
      "survey": "https://ir.tesla.com/press-release/earnings-consensus-third-quarter-2026",
      "announced": "2026-10-21",
      "exhibit": "https://www.sec.gov/Archives/edgar/data/1318605/000162828026066738/exhibit9914.htm",
      "gaap": {
        "meanCents": 23,
        "inputs": 23,
        "actualCents": 22
      },
      "nonGaap": {
        "meanCents": 45,
        "inputs": 23,
        "actualCents": 48
      }
    }
  ],
  "lastFiledAt": "2026-10-22T00:12:41Z",
  "checkedAt": "2026-12-15T08:58:14Z",
  "holdings": {
    "SPY": {
      "weightBp": 152,
      "accession": "0001410368-26-123764",
      "acceptedAt": "2026-11-25T17:49:45Z"
    },
    "QQQ": {
      "weightBp": 283,
      "accession": "0001067839-26-000035",
      "acceptedAt": "2026-11-30T20:51:13Z"
    }
  },
  "sha256": "20c624ff13927ce773154f642d56a3685856279148a37b9db93d00bd81ddad45"
} as const;
