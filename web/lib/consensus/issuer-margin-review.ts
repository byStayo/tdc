// This vintage is fixed for old archives. Verify the filings, fund weights
// and reviewed issuer facts on the publishing host before every new issue.
export const MARGIN_REVIEWED = "2026-12-13T17:26:52.000Z";
export const MARGIN_FACTS = {
  "quarters": [
    {
      "periodEnd": "2026-03-31",
      "estimateDate": "2026-04-17",
      "contributors": 20,
      "expectedTenths": 25,
      "actualTenths": 42,
      "announced": {
        "accession": "0001628280-26-026551",
        "filed": "2026-04-22",
        "acceptedAt": "2026-04-22T20:10:44Z"
      },
      "reported": {
        "accession": "0001628280-26-026673",
        "filed": "2026-04-23",
        "acceptedAt": "2026-04-23T01:43:00Z"
      }
    },
    {
      "periodEnd": "2026-06-30",
      "estimateDate": "2026-07-17",
      "contributors": 23,
      "expectedTenths": 54,
      "actualTenths": 14,
      "announced": {
        "accession": "0001628280-26-049213",
        "filed": "2026-07-22",
        "acceptedAt": "2026-07-22T20:35:52Z"
      },
      "reported": {
        "accession": "0001628280-26-049270",
        "filed": "2026-07-23",
        "acceptedAt": "2026-07-23T01:02:31Z"
      }
    },
    {
      "periodEnd": "2026-09-30",
      "estimateDate": "2026-10-19",
      "contributors": 23,
      "expectedTenths": 25,
      "actualTenths": 26,
      "announced": {
        "accession": "0001628280-26-066738",
        "filed": "2026-10-21",
        "acceptedAt": "2026-10-21T20:41:42Z"
      },
      "reported": {
        "accession": "0001628280-26-066775",
        "filed": "2026-10-22",
        "acceptedAt": "2026-10-22T00:12:41Z"
      }
    }
  ],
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
  "checkedAt": "2026-12-13T17:24:11Z",
  "sha256": "cd2152f1606d45c78d625589177b696e77bf208720047b49a567c118df162e70"
} as const;
