// Dated numerical facts only. Recomputed at issue from the original SEC filings
// by scripts/verify-fund-reports.py. Preserve this vintage for archive replay.
export const FUND_REPORT_CHECKED = "2026-12-13T09:08:41.354Z";
export const FUND_REPORT_FACTS = {
  "IWM": {
    "rows": [
      {
        "symbol": "FROG",
        "range": [
          164000000,
          166000000
        ],
        "reported": 179170000,
        "following": [
          183000000,
          185000000
        ],
        "priorWeight": "0.306999925963",
        "weight": "0.355414801817",
        "clocks": [
          "2026-08-06T20:10:12Z",
          "2026-11-05T21:08:29Z",
          "2026-11-06T21:47:32Z"
        ]
      },
      {
        "symbol": "QLYS",
        "range": [
          185500000,
          187500000
        ],
        "reported": 188049000,
        "following": [
          191000000,
          193000000
        ],
        "priorWeight": "0.154795816738",
        "weight": "0.225476491715",
        "clocks": [
          "2026-08-04T20:09:15Z",
          "2026-11-09T21:08:26Z",
          "2026-11-09T22:07:36Z"
        ]
      }
    ],
    "membershipFiled": "2026-11-27T18:42:54Z",
    "retrievedAt": "2026-12-13T08:58:32.355Z",
    "sha256": "f132afe4bcf3f52ce318f2af8e08339438ecdeb8cee2444118af0071bf907af2"
  },
  "TLT": {
    "income": 990035507,
    "paid": 959885554,
    "operations": -3137979753,
    "earnedCents": 197,
    "paidCents": 195,
    "openingNavCents": 9074,
    "closingNavCents": 8248,
    "operationsCents": -631,
    "filedAt": "2026-11-05T15:53:03Z",
    "retrievedAt": "2026-11-24T12:47:34Z",
    "sha256": "87d6e6d241c0b1a41b969d8cd44d6e9501881dad94bb87a7021795969c5efc5b"
  }
} as const;
