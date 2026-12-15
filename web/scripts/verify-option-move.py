"""Independent five-market sign test on the original dated CFTC comparison."""
import json
from pathlib import Path
import runpy

HEDGE = runpy.run_path(str(Path(__file__).with_name("verify-hedge-positions.py")))
BASE = HEDGE["BASE"]
WEB, DATA, CONTROL = BASE["WEB"], BASE["DATA"], BASE["SRC"]
private, check, sha, funds, stamp, js_hash = (HEDGE[k] for k in
    ("private", "check", "sha", "funds", "stamp", "js_hash"))
POLICY = "be26986c5a04f4be8891b85e56b9eb82833e51735e0580b4894f091452b1b8ee"
INPUT = "440ff093044c0bf6135300d9fe451be1f7cd6b32ca78e7038df88bb38331d09f"
OUTPUT = "8aee30f4e4f1618e70b42860c770b998e90808bd881835a7ad7bcea31e454460"


def sign(x):
    return int(x > 0) - int(x < 0)


def prepare():
    check(sha((WEB/"docs/OPTION_MOVE_TEST.md").read_bytes()) == POLICY, "Rule changed")
    manifest, days, matched = HEDGE["inputs"]()
    calendar = json.loads(private(HEDGE["WORK"]/"inputs.json"))["inputs"]
    table = HEDGE["tables"](manifest["files"])
    panel = []
    for row, (i, _) in zip(calendar, matched, strict=True):
        check(days[i].isoformat() == row["day"], "Wrong release morning")
        source = {k: row[k] for k in ("day", "at", "prior", "report")}
        source["signals"] = []
        for code, fund in zip(BASE["CODES"], funds, strict=True):
            levels = []
            for period in (row["prior"], row["report"]):
                future, both = (table[(period, code, leg)] for leg in ("FutOnly", "Combined"))
                check(max(future[0], both[0]) < stamp(row["at"]), "Late publication")
                total, _, _, longs, shorts = future[1]
                combined, _, _, all_longs, all_shorts = both[1]
                net = longs - shorts
                options = all_longs - all_shorts - net
                check(abs(options) <= combined - total + 1, "Excessive exposure")
                levels.append((net, options))
            change = levels[1][1] - levels[0][1]
            source["signals"].append(dict(fund=fund, change=change,
                direction=sign(change) if abs(change) > 2 else 0, futures=sign(levels[1][0] - levels[0][0])))
        panel.append(source)
    check(js_hash(dict(method="prelaunch-cftc-options-change-v1", base=HEDGE["MANIFEST"], inputs=panel)) == INPUT,
          "Source panel changed")
    return days, matched, panel


def evaluate(rows, final):
    calls = [r for r in rows if r["hit"] is not None]
    controls = []
    for pos, name in enumerate(("alwaysUp", "coin", "futures")):
        diff = [r["hit"] - r["comparison"][pos] if r["hit"] is not None else 0 for r in rows]
        controls.append(dict(name=name, hits=sum(r["comparison"][pos] for r in calls),
                             gain=sum(diff)/len(rows), lower=BASE["lower"](diff) if final else None))
    return {"dates":len(rows), "calls":len(calls), "correct":sum(r["hit"] for r in calls),
            "ties":sum(r["tie"] for r in rows), "abstentions":len(rows)-len(calls), "controls":controls,
            "pass":all(c["gain"] > .01 and c["lower"] > 0 for c in controls) if final else None}


def verify():
    days, matched, inputs = prepare()
    report = json.loads(private(DATA/"private-research/option-move-v1/comparison.json", OUTPUT))
    check(report["inputs"] == INPUT and report["policy"] == POLICY and report["eligibleForPromotion"] is False
          and report["boundary"] == BASE["support"]["CUTOFF"], "Unexpected scope")
    folder = DATA/"private-technical-momentum"
    index = json.loads(private(folder/"prelaunch-technical-momentum-volatility-v1.json", CONTROL["CONTROL"]))
    check(index["before"] == report["boundary"], "Price control date differs")
    for j, (fund, saved) in enumerate(zip(funds, report["results"], strict=True)):
        bars = CONTROL["domestic"](folder, index["cohorts"][j], fund, days)
        check(saved["fund"] == fund and saved["priceHash"] == js_hash(bars), "Price comparison mismatch")
        output = []
        for (i, _), row in zip(matched, inputs, strict=True):
            bar, obs = bars[i], row["signals"][j]
            start, end = stamp(bar["openAt"]), stamp(bar["closeAt"])
            check(stamp(row["at"]) < start < end < stamp(index["before"]) and
                  (end - start).total_seconds() == 23400 and bar["session"] == row["day"], "Invalid session")
            actual = bar["close"] > bar["open"]
            raw, futures = obs["direction"], obs["futures"]
            hit = int((raw > 0) == actual) if raw else None
            vs = [int(actual), .5, int((futures > 0) == actual) if futures else .5] if raw else [0, 0, 0]
            output.append(dict(day=row["day"], direction=raw, up=actual, tie=bar["open"] == bar["close"],
                               futures=futures, hit=hit, comparison=vs))
        check(output == saved["rows"], "Different dates, calls or outcomes")
        for key, part in (("early", output[:117]), ("validation", output[117:156]), ("test", output[156:])):
            check(evaluate(part, key == "test") == saved[key], "Different comparison for "+fund+" "+key)
        t = saved["test"]
        print(fund, t["correct"], "correct of", t["calls"], "passed", t["pass"])
    print("Verified all 975 original pairs, 195 final dates across funds and all 15 bounds.")


if __name__ == "__main__":
    verify()
