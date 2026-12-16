// SPY and DIA estimates from World Money Roadmap (https://www.worldmoneyroadmap.com/en/data/, CC BY 4.0).
// Adjusted EPS expressed in cents, matched to issuer releases and SEC fund filings.
export const ADJUSTED_REVIEWED = "2026-12-14T18:14:40.512Z";
// IWM uses the comparison reported in both Peoples Bancorp exhibits.
export const PEBO_REVIEWED = "2026-12-15T02:26:51.000Z";
export const ADJUSTED_FACTS = {
  "IWM": {
    "fund": "IWM",
    "holdingsDate": "2026-09-30",
    "accession": "0002071691-26-029078",
    "holdingAcceptedAt": "2026-11-27T18:42:54Z",
    "results": [
      {
        "symbol": "PEBO",
        "name": "Peoples Bancorp",
        "quarter": "Q3 FY2026",
        "periodEnd": "2026-09-30",
        "filed": "2026-10-20",
        "acceptedAt": "2026-10-20T10:09:10Z",
        "release": "https://www.sec.gov/Archives/edgar/data/318300/000031830026000231/q32026earningspresentati.htm",
        "preview": "https://www.investing.com/news/earnings/peoples-bancorp-earnings-in-focus-after-728m-acquisition-deal-93CH-4957718",
        "previewDate": "2026-10-19",
        "gaapCents": 91,
        "adjustedCents": 104,
        "estimateCents": 93,
        "call": "https://www.sec.gov/Archives/edgar/data/318300/000031830026000235/ex991q32026conferencecallt.htm",
        "financials": "https://www.sec.gov/Archives/edgar/data/318300/000031830026000241/0000318300-26-000241-index.htm",
        "confirmedAt": "2026-10-29T19:17:40Z",
        "weightBp": 4
      }
    ],
    "checkedAt": "2026-12-15T02:15:46.000Z",
    "sha256": "d22b4d90dbf648f98dd39814305c7be45e825d45cf7098effdc8646f2044a40a"
  },
  "SPY": {
    "fund": "SPY",
    "holdingsDate": "2026-09-30",
    "accession": "0001410368-26-123764",
    "holdingAcceptedAt": "2026-11-25T17:49:45Z",
    "results": [
      {
        "symbol": "V",
        "name": "Visa",
        "quarter": "Q4 FY2026",
        "periodEnd": "2026-09-30",
        "filed": "2026-10-27",
        "acceptedAt": "2026-10-27T20:05:22Z",
        "release": "https://www.sec.gov/Archives/edgar/data/1403161/000140316126000126/q42026earningsrelease.htm",
        "preview": "https://www.investing.com/news/stock-market-news/visa-fiscal-earnings-preview-guidance-and-vas-growth-in-focus-93CH-4976651",
        "previewDate": "2026-10-27",
        "gaapCents": 319,
        "adjustedCents": 348,
        "estimateCents": 344,
        "weightBp": 93
      },
      {
        "symbol": "MDT",
        "name": "Medtronic",
        "quarter": "Q2 FY2027",
        "periodEnd": "2026-10-30",
        "filed": "2026-11-24",
        "acceptedAt": "2026-11-24T11:32:02Z",
        "release": "https://www.sec.gov/Archives/edgar/data/1613103/000162828026075604/exhibit991-fy27q2earningsr.htm",
        "preview": "https://www.investing.com/news/earnings/medtronic-earnings-in-focus-as-robotic-surgery-ambitions-meet-reality-93CH-5045926",
        "previewDate": "2026-11-23",
        "gaapCents": 220,
        "adjustedCents": 134,
        "estimateCents": 133,
        "weightBp": 17
      },
      {
        "symbol": "KR",
        "name": "Kroger",
        "quarter": "Q3 FY2026",
        "periodEnd": "2026-11-07",
        "filed": "2026-12-03",
        "acceptedAt": "2026-12-03T12:04:21Z",
        "release": "https://www.sec.gov/Archives/edgar/data/56873/000110465926134087/tm2630942d1_ex99-1.htm",
        "preview": "https://www.investing.com/news/earnings/kroger-earnings-on-deck-can-new-ceo-restore-grocery-momentum-93CH-5061903",
        "previewDate": "2026-12-02",
        "gaapCents": 111,
        "adjustedCents": 123,
        "estimateCents": 116,
        "weightBp": 5
      }
    ],
    "checkedAt": "2026-12-14T18:07:22.000Z",
    "sha256": "c967b996bd29e2564f8ce7acb26c3807767ee8ba4162f663fda8bd0dfdb506c5"
  },
  "DIA": {
    "fund": "DIA",
    "holdingsDate": "2026-07-31",
    "accession": "0001410368-26-095867",
    "holdingAcceptedAt": "2026-09-18T19:20:26Z",
    "results": [
      {
        "symbol": "V",
        "name": "Visa",
        "quarter": "Q4 FY2026",
        "periodEnd": "2026-09-30",
        "filed": "2026-10-27",
        "acceptedAt": "2026-10-27T20:05:22Z",
        "release": "https://www.sec.gov/Archives/edgar/data/1403161/000140316126000126/q42026earningsrelease.htm",
        "preview": "https://www.investing.com/news/stock-market-news/visa-fiscal-earnings-preview-guidance-and-vas-growth-in-focus-93CH-4976651",
        "previewDate": "2026-10-27",
        "gaapCents": 319,
        "adjustedCents": 348,
        "estimateCents": 344,
        "weightBp": 414
      }
    ],
    "checkedAt": "2026-12-14T18:05:31.000Z",
    "sha256": "060fbedad6b79c1871c8ed7ac269874e4d7fae42b80f76126edea5ff2adc43ae"
  }
} as const;
