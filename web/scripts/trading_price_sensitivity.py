"""Bounded offline comparison on the training split only. No price-output switch."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys

from trading_commodity_files import FUNDS, check_plan, original, rows
from trading_commodity_source import ROOT, read_file

HOME = ROOT / ".consensus/private-research"
FILES = Path(__file__).with_name("price-sensitivity.json")
ORIGINAL = "91fc0cb8a26d8ce3b3189cc71b59b5a51a6dc72bb55756c9e70e5ed9a41be414"
PANEL = "84c063345067e580f7ce0e493c41f009dda3cb3ae6a1373326d0e32970e557b1"
DATES = "f094cdff21ffbd9839f718b4586d59f27cf911ae9fb667e342371980f25f3c82"


def pinned(path, digest):
    content = read_file(path)
    if sha256(content).hexdigest() != digest:
        raise ValueError("Changed research file")
    return json.loads(content)


def window():
    training = pinned(HOME / "family-additions-v1/inputs.json", ORIGINAL)["days"]
    history = pinned(HOME / "fifteen-v1/inputs.json", PANEL)["rows"][:165]
    if (len(training) != 165 or training != [r["day"] for r in history] or
            sha256(json.dumps(training, separators=(",", ":")).encode()).hexdigest() != DATES or
            any(not "2024-01-03" <= r["previous"] < r["day"] <= "2024-12-10" for r in history)):
        raise ValueError("The training calendar changed")
    return sorted(set(training).union(r["previous"] for r in history))


def sample(content, dates):
    if not dates or dates != sorted(set(dates)) or dates[0] < "2024-01-03" or dates[-1] > "2024-12-10":
        raise ValueError("Training dates only")
    take = set(dates)
    eligible = []
    for date, (opening, _, _, close, volume) in rows(content, False):
        if date in take:
            if volume <= 0:
                raise ValueError("No qualifying volume")
            eligible.append([date, float(opening), float(close)])
        if date >= dates[-1]:
            break
    if [v[0] for v in eligible] != dates:
        raise ValueError("A training or prior day is missing")
    return eligible


def load():
    check_plan()
    plan = json.loads(FILES.read_bytes())
    if list(plan["daily"]) != list(FUNDS) or plan["dates"] != DATES:
        raise ValueError("Unexpected research scope")
    dates = window()
    result = []
    for fund in FUNDS:
        data, pin, _ = original(fund, "daily")
        if pin != plan["daily"][fund]:
            raise ValueError("Daily CSV differs from the frozen file")
        result.append({"fund": fund, "sha256": pin, "series": sample(data, dates)})
    return result


def run():
    if sys.argv[1:] not in ([], ["--record"]):
        raise ValueError("Expected no options or --record")
    packet = json.dumps(load(), separators=(",", ":")).encode()
    cmd = ["node", "--experimental-strip-types", "scripts/trading-price-sensitivity.ts",
           "--private-pipe", *sys.argv[1:]]
    return subprocess.run(cmd, input=packet, cwd=ROOT, timeout=240, check=False).returncode


if __name__ == "__main__":
    try:
        sys.exit(run())
    except (ValueError, KeyError, OSError, RuntimeError, subprocess.TimeoutExpired):
        sys.exit("Could not reconstruct the sealed five-fund training slice.")
