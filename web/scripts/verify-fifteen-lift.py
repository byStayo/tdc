"""Verify the diagnostic against original prelaunch labels with no refit or network."""
import json
from pathlib import Path
import runpy
import subprocess
import numpy as np

W = runpy.run_path(str(Path(__file__).with_name("verify-fifteen-walk.py")))
check, near, sha, WEB = [W[k] for k in ("check", "near", "sha", "WEB")]


def main():
    check(sha((WEB / "docs/FIFTEEN_SIGNAL_LIFT.md").read_bytes()) ==
          "6eb043c0396ac6f1e515dc348569dcd1fef010497d0704aa848ed246441b197f", "Diagnostic changed")
    _, _, frames, _ = W["inputs"]()
    saved = W["get"](W["ROOT"] / "predictions.json",
                     "433746ea9445374996b300e85dd88ca18dc6fcbd506e52001e9773a38d0da855")
    totals, probabilities, prior = [], [], []
    for fund, panel, (_, outcomes, _, _) in zip(W["FUNDS"], saved["panel"], frames, strict=True):
        check(panel["fund"] == fund and panel["up"] == outcomes[125:].tolist(), "Observed direction changed")
        totals.append(outcomes[125:])
        p, base = [], []
        for start, fold in zip(W["STARTS"], panel["folds"], strict=True):
            freq = outcomes[:start].mean()
            check(freq == fold["prevalence"] and 0 < freq < 1, "Historical rise rate changed")
            base.extend([freq] * 25)
            p.extend(np.array([c["forecasts"] for c in fold["fits"][4:19]]).T)
        prior.append(base)
        probabilities.append(p)
    p = np.array(probabilities)
    y, freq = np.array(totals, dtype=bool), np.array(prior)
    check(p.shape == (5, 150, 15), "Missing forecasts")
    decisions = np.array([np.median(p, axis=2) > .5, freq > .5, np.median(p, axis=2) > freq])
    equal = np.sum(p == freq[:, :, None], axis=2)
    program = """
        import {walkEvidence} from "./lib/consensus/private-fifteen-walk.ts";
        import {signalLift} from "./lib/consensus/fifteen-lift.ts";
        console.log(JSON.stringify(signalLift((await walkEvidence(process.cwd())).panel)));
    """
    report = json.loads(subprocess.check_output(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", program], cwd=WEB))
    index = W["starts"]()
    for k, (fund, row) in enumerate(zip((*W["FUNDS"], "ALL"), report, strict=True)):
        section = slice(k, k+1) if k < 5 else slice(None)
        known, guesses = y[section], decisions[:, section]
        match = guesses == known
        agree = np.sum(guesses[0] == guesses[1])
        check((row["fund"], row["n"], row["rises"], row["shared"], row["ties"]) ==
              (fund, known.size, known.sum(), agree, equal[section].sum()), "Diagnostic totals changed")
        for i, name in enumerate(("majority", "history", "relative")):
            m = row["metrics"][i]
            check((m["name"], m["up"], m["hits"]) == (name, guesses[i].sum(), match[i].sum()),
                  "Changed direction or hit count")
            a, b = match[i][known].mean(), match[i][~known].mean()
            near([m["sensitivity"], m["specificity"], m["balanced"]], [a, b, (a+b)/2], "Class recalls")
        for i, obj in enumerate(row["differences"]):
            changed = guesses[i] != guesses[2]
            corrected = match[2] & changed
            check((obj["changed"], obj["fixed"], obj["spoiled"]) ==
                  (changed.sum(), corrected.sum(), (changed & ~corrected).sum()), "Switched calls")
            delta = match[2].astype(float) - match[i]
            per_date = delta.mean(axis=0)
            chunks = np.lib.stride_tricks.sliding_window_view(np.pad(per_date,(0,9),"wrap"),10)
            gain = np.sort(chunks.mean(axis=1)[index].mean(axis=1))
            near([obj["gain"], obj["lower"], obj["upper"]],
                 [delta.mean(), gain[1250], gain[48749]], "Synchronized blocks")
    print("Checked every historical rate, both outcome classes, all changed decisions and twelve intervals.")


if __name__ == "__main__":
    main()
