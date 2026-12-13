"""Check actual reported equity holdings for the December 2026 revenue comparison."""
from pathlib import Path
from hashlib import sha256
import json
import runpy
import sys

here = Path(__file__).parent
sec = runpy.run_path(str(here / "collect-sec-etf-flows.py"))
positions = runpy.run_path(str(here / "read-analyst-holdings.py"))["unique_positions"]
funds = {
    "SPY": ("0001410368-26-123764", "2026-09-30", ["US5951121038", "US6541061031", "US2371941053"]),
    "QQQ": ("0001067839-26-000035", "2026-09-30", ["US5951121038"]),
    "IWM": ("0002071691-26-029078", "2026-09-30", ["US0009571003"]),
    "DIA": ("0001410368-26-095867", "2026-07-31", ["US6541061031"]),
}


def verify(root):
    result = []
    for fund, (accession, day, codes) in funds.items():
        path = root / ".consensus/private-sec-etf-flows/v1" / fund / accession
        meta = sec["read_receipt"](path, fund)
        if meta["periodEnd"] != day or meta["accession"] != accession or meta["symbol"] != fund:
            raise ValueError("Unexpected holding identity")
        xml = sec["protected"](path / "filing.xml", 8_000_000)
        if sha256(xml).hexdigest() != meta["xmlSha256"]:
            raise ValueError("Changed original holding")
        for code, entry in zip(codes, positions(xml, codes)):
            result.append({"fund":fund, "isin":code, "company":entry[0], "verifiedAt":meta["verifiedAt"],
                           "asOf":day, "accepted":meta["acceptedAt"], "accession":accession,
                           "filing":meta["xmlSha256"], "index":meta["indexSha256"]})
    return result


if __name__ == "__main__":
    print(json.dumps(verify(Path(sys.argv[1])), allow_nan=False))
