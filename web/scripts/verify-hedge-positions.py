"""Compare frozen morning inputs to original CFTC annual files before opening any prices."""
import base64
import csv
import io
import json
import runpy
import sys
import zipfile
from pathlib import Path

BASE = runpy.run_path(str(Path(__file__).with_name("verify-futures-accounts.py")))
check, private, sha, close, stamp, funds = (BASE[k] for k in ("check", "private", "sha", "close", "stamp", "funds"))
js_hash = BASE["support"]["js_hash"]
WORK = BASE["DATA"] / "private-tff-hedges" / "v1"
CODES = (*BASE["CODES"], "1170E1")
MANIFEST = "3e3451bdae2d584f26493ac2bf38336b750f61be81dc6d7d1ffb96ae49f20d3b"
POLICY = "e637c743f9f66d43373b23d89dd3c2118765b3c636a04d110e440612496fba02"


def tables(files):
    def data(kind, year):
        name = f"{kind}-{year}"
        record = json.loads(private(WORK / (name + ".json")))
        body = base64.b64decode(record["bytes"], validate=True)
        check(js_hash(record) == files[name] and sha(body) == record["sha256"], "Changed agency receipt")
        return body, record["url"], stamp(record["retrievedAt"])

    weeks, printed = {}, {}
    for year in range(2022, 2027):
        content, source, received = data("table", year)
        check(source.startswith("https://publicreporting.cftc.gov/resource/udgc-27he.json?"), "Wrong table")
        rows = json.loads(content)
        check(120 <= len(rows) < 700, "Missing or incomplete CFTC download")
        for r in rows:
            d, code, kind = r["report_date_as_yyyy_mm_dd"][:10], r["cftc_contract_market_code"], r["futonly_or_combined"]
            k = (d, code, kind)
            first, last = stamp(r[":created_at"]), stamp(r[":updated_at"])
            check(code in CODES and k not in weeks and kind in ("FutOnly","Combined") and
                  "2022-09-06" <= d <= "2026-10-27" and d[:4] == str(year) and
                  r["id"] == d[2:].replace("-", "") + code + kind[0] and first <= last <= received and
                  str(first.astimezone(BASE["ny"]).date()) >= d, "Wrong contract, date, publication or revision")
            numbers = tuple(int(r[name]) for name in ("open_interest_all", "asset_mgr_positions_long",
                "asset_mgr_positions_short", "lev_money_positions_long", "lev_money_positions_short"))
            check(numbers[0] > 0 and all(0 <= n <= numbers[0] for n in numbers), "Bad open interest")
            weeks[k] = (last, numbers, r["market_and_exchange_names"], r["contract_units"])

        for form, kind in (("fut","FutOnly"), ("com","Combined")):
            body, link, _ = data(form, year)
            check(link == f"https://www.cftc.gov/files/dea/history/{form}_fin_txt_{year}.zip", "Wrong archive")
            with zipfile.ZipFile(io.BytesIO(body)) as archive:
                expected = "Fin" + form.title() + "YY.txt"
                check(archive.namelist() == [expected] and archive.getinfo(expected).file_size < 8_000_000,
                      "Unexpected archive size or layout")
                stream = io.StringIO(archive.read(expected).decode("latin-1"), newline="")
                for row in csv.DictReader(stream, strict=True):
                    code = row["CFTC_Contract_Market_Code"].strip()
                    date = row["Report_Date_as_YYYY-MM-DD"]
                    if code not in CODES or not "2022-09-06" <= date <= "2026-10-27":
                        continue
                    k = (date, code, kind)
                    check(k not in printed and row["FutOnly_or_Combined"].strip() == kind and
                          row["As_of_Date_In_Form_YYMMDD"] == date[2:].replace("-", "") and
                          row["CFTC_Contract_Market_Code_Quotes"].strip() == code and date[:4] == str(year),
                          "Duplicate or mismatched annual position")
                    counts = tuple(int(row[name]) for name in ("Open_Interest_All", "Asset_Mgr_Positions_Long_All",
                        "Asset_Mgr_Positions_Short_All", "Lev_Money_Positions_Long_All", "Lev_Money_Positions_Short_All"))
                    printed[k] = counts, row["Market_and_Exchange_Names"].strip(), row["Contract_Units"].strip()
    check(weeks.keys() == printed.keys(), "Agency calendar and annual files differ")
    for k in printed:
        check(weeks[k][1:] == printed[k], "Agency fields disagree on " + "/".join(k))
    print("Reconciled", len(printed), "positions in 10 CFTC annual archives and five table responses.", flush=True)
    return weeks


def inputs():
    check(sha((BASE["WEB"] / "docs/HEDGE_POSITIONS.md").read_bytes()) == POLICY, "Protocol changed")
    source = json.loads(private(WORK / "inputs.json","cbd856f989632269ebcd1495dc24594d5c827c0d0b6a210d67e45da7a570ccee"))
    check(js_hash(source["manifest"]) == MANIFEST, "Different source files or dates")
    table = tables(source["manifest"]["files"])
    original = json.loads(private(BASE["WORK"] / "inputs.json", BASE["INPUTS"]))
    days = BASE["support"]["trading_days"]("2022-01-03", "2026-11-02")
    matched = BASE["calendar"](days, original["rows"])
    used = []
    for previous, row, (i, controls) in zip(original["rows"], source["inputs"], matched, strict=True):
        check(all(row[key] == previous[key] for key in ("prior", "report", "day", "at")), "Calendar changed")
        at = stamp(row["at"])

        def get(code, date, kind):
            latest, (total, al, ash, ll, ls), *_ = table[(date, code, kind)]
            check(latest < at, "Revision after original morning")
            return total, al-ash, ll-ls

        def levels(code, date):
            n, asset, net = get(code, date, "FutOnly")
            combined, _, both = get(code, date, "Combined")
            vx, _, risk = get("1170E1", date, "FutOnly")
            check(combined >= n, "Futures exceed combined interest")
            return (asset/n, net/n, (both-net)/n, risk/vx)

        values = []
        for code, base, saved in zip(BASE["CODES"], controls, row["values"], strict=True):
            xs = [b-a for a,b in zip(levels(code,row["prior"]), levels(code,row["report"]), strict=True)]
            check(xs[:2] == base[:2], "Reported positions differ from prior study")
            for a,b in zip(xs, saved, strict=True):
                close(a,b,"Different exposure")
            values.append(xs)
        used.append((i,values))
    check(len(used) == 195, "Not all 195 mornings were reproduced")
    print("Verified 3,900 individual features on 195 original mornings before settlement.", flush=True)
    return source["manifest"], days, used


def score(rows, result, detail):
    from statistics import fmean
    fit = BASE["MODEL"]
    truth = [target for _,target in rows[156:]]
    check(len(truth) == 39 and sum(truth) == result["testUp"], "Changed outcome distribution")

    def estimates(width, key):
        data = [(x[:width], y) for x,y in rows]
        choices = []
        for penalty in (.01,.1,1,10):
            model = fit["fit"](data[:117], penalty)
            choices.append((fmean(fit["losses"](model, data[117:156])),penalty,model))
        _, penalty, model = min(choices)
        check(penalty == detail[key]["penalty"], "Changed validation selection")
        return [fit["probability"](model, x) for x,_ in data[156:]]

    full = estimates(4, "full")
    controls = {"reported":estimates(2,"base"),"prevalence":[fmean(y for x,y in rows[:117])] * 39, "coin":[.5]*39}

    def losses(values, saved, summary):
        for a,b in zip(values, saved, strict=True):
            close(a,b,"Forecast mismatch")
        hits = sum((x>.5) == y for x,y in zip(values,truth,strict=True))
        errors = [(x-y)**2 for x,y in zip(values,truth,strict=True)]
        check(hits == summary["hits"], "Wrong hit count")
        close(fmean(errors),summary["brier"],"Brier mismatch")
        return errors

    errors = losses(full, detail["probabilities"], result)
    passed = True
    for (key, predictions), other in zip(controls.items(), result["controls"], strict=True):
        check(key == other["control"], "Wrong benchmark")
        original = losses(predictions,detail["alternatives"][key],other)
        delta = [a-b for a,b in zip(original, errors, strict=True)]
        bound = BASE["lower"](delta)
        close(bound,other["lower"],"Bootstrap mismatch")
        close(fmean(delta),other["gain"],"Brier gain mismatch")
        passed &= fmean(delta) > .01 and bound > 0
    check(passed == result["pass"], "Different classification")


def verify():
    source, days, used = inputs()
    report = json.loads(private(WORK/"comparison.json","4583466220d4ab0dae3acd5007a9e5a1fd35df666ec8fff61f2e95d6d5e19d83"))
    detail = json.loads(private(WORK/"predictions.json","ee0159d9aaafee7a0cf58195fb41a54c6ac00f2c2b4d3c490710f978073691e1"))
    check(report["manifest"] == source and report["eligibleForPromotion"] is False, "Wrong comparison scope")
    folder = BASE["DATA"] / "private-technical-momentum"
    source = BASE["SRC"]
    controls = json.loads(private(folder/"prelaunch-technical-momentum-volatility-v1.json",source["CONTROL"]))
    for i,(fund,r,d) in enumerate(zip(funds,report["results"],detail,strict=True)):
        tape = source["domestic"](folder,controls["cohorts"][i],fund,days)
        check(r["fund"] == d["fund"] == fund and report["prices"][i] == {"fund":fund,"hash":js_hash(tape)},
              "Price controls differ")
        check(r["split"] == {"train":117,"validation":39,"test":39,"trainEnds":tape[used[116][0]]["closeAt"],
              "testStarts":BASE["clock"](days[used[156][0]],8,0,BASE["ny"]),"testEnds":tape[used[-1][0]]["closeAt"]},
              "Wrong out of sample dates")
        check(r["ties"] == sum(tape[j]["close"] == tape[j]["open"] for j,_ in used), "Different tie count")
        score([(x[i],int(tape[j]["close"] > tape[j]["open"])) for j,x in used],r,d)
        print(fund,"verified 195 outcomes, 39 final estimates and all three benchmarks",flush=True)
    print("Verified 975 private outcomes, 195 final probabilities and 15 simultaneous bounds.")


if __name__ == "__main__":
    if sys.argv[1:] == ["--inputs"]:
        inputs()
    elif not sys.argv[1:]:
        verify()
    else:
        raise SystemExit("Use --inputs or no arguments")
