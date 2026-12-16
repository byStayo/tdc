"""Offline closed-form replay of the five chronological confidence checks."""
from pathlib import Path
import runpy
import numpy as np

V=runpy.run_path(str(Path(__file__).with_name("verify-fund-calendars.py")))
read, check, near, sha=(V[k] for k in ("read","check","near","sha"))
root=V["ROOT"]
pins=dict(plan="e7fa04e7ba0a083520a3bf7179014d00ad64ba7e8ab054a629edb35ea82aa0e6",
          compare="0d85f54346953e65bf743f381d2293857665ab1b3235dcad55d0fa1bbbebae56",
          frozen="ee056ffb09f87ab7f32149818fa1e353c42b9e7bdac05d673e4b3caf514a4d29",
          second="d5cdd81d0bba19a8d9c7c1628ef33603558680094fc588d8bc937b400751a8a1")


def verify_counts(p,y,record):
    calls=p!=.5
    check((int(calls.sum()),int((~calls).sum()),int((calls & ((p>.5)==y)).sum()))==
          (record["calls"],record["abstentions"],record["hits"]), "Directions or abstentions changed")
    brier=((p-y)**2).mean()
    confidence=((p-.5)**2).mean()
    alignment=((p-.5)*(2*y-1)).mean()
    near([brier,confidence,alignment],[record["brier"],record["confidence"],record["alignment"]],"Error decomposition")


def verify():
    report,h=read(root.parent/"fifteen-confidence-v1/results.json")
    panel,p=read(root/"comparison.json")
    index,s=read(root/"forecasts.json")
    source,e=read(root.parent/"fund-price-check-v1/scores.json")
    identity=dict(plan=sha((V["WEB"]/"docs/FIFTEEN_CONFIDENCE.md").read_bytes()),compare=p,frozen=s,second=e)
    check(identity==pins=={k:report[k] for k in pins} and panel["forecasts"]==s and
          tuple(report["channels"])==V["TERMS"] and len(report["results"])==5, "Changed data or policy")
    total=0
    for k,fund in enumerate(V["FUNDS"]):
        predictions,signature=read(root/f"predictions-{fund}.json")
        check(signature==index["records"][k],"Predictions differ")
        f=predictions["prediction"]["folds"]
        series={key:np.array([v for r in f for m in r["extended"]["fits"] if m["id"]==key for v in m["forecasts"]])
                for key in ("joint","twelve","macro",*["only-"+key for key in V["TERMS"]])}
        data=panel["reader"]["funds"][k]
        days=[r["day"] for r in data["tests"]]
        y=np.array([r["up"] for r in data["tests"]])
        record=report["results"][k]
        summary=record["summary"]
        n=len(y)
        check(n==summary["n"]==V["TEST"][k] and fund==record["fund"]==data["fund"]==source["results"][k]["fund"]
              and days==sorted(set(days))==[d for row in f for d in row["days"]]==[r["day"] for r in record["forecasts"]],
              "Different date sequence")
        direct=np.stack([series["joint"],*[series["only-"+key] for key in V["TERMS"]]],axis=1)
        d=direct-.5
        # Explicit prior prefixes, independent of the update code.
        factors=np.stack([np.clip((d[:i].T@(y[:i]-.5))/(.25+(d[:i]**2).sum(axis=0)),0.,1.)
                          for i in range(n+1)])
        adjusted=.5+factors[:-1]*d
        corrected=np.array([[r["joint"],*r["calls"]] for r in record["forecasts"]])
        near(adjusted,corrected,"Independent corrected estimates")
        near(adjusted[:,1:].mean(axis=1),[r["equal"] for r in record["forecasts"]],"Corrected equal estimates")
        near(factors[-1],[summary["jointFactor"],*[m["factor"] for m in summary["families"]]],"Ending weights")
        for j,family in enumerate(summary["families"],1):
            verify_counts(direct[:,j],y,family["raw"])
            verify_counts(adjusted[:,j],y,family["adjusted"])
            check(family["coin"]==.25,"Wrong constant comparison")
        benchmark=dict(joint=series["joint"],equal=direct[:,1:].mean(axis=1),majority=(direct[:,1:]>.5).mean(axis=1),
                       twelve=series["twelve"],macro=series["macro"],technicals=series["only-technicals"],
                       prevalence=np.array([r["extended"]["prevalence"] for r in f for _ in r["days"]]),coin=np.full(n,.5))
        weights=V["weights"](n)
        for est,prob,row in zip(["joint","equal"],[adjusted[:,0],adjusted[:,1:].mean(axis=1)],summary["methods"],strict=True):
            check(est==row["name"] and [m["control"] for m in row["comparisons"]]==list(benchmark),"Control columns")
            verify_counts(benchmark[est],y,row["raw"])
            verify_counts(prob,y,row["adjusted"])
            diff=np.stack([(b-y)**2-(prob-y)**2 for b in benchmark.values()],axis=1)
            gain=diff.mean(axis=0)
            rank=int(50000*.05/285)
            lower=np.partition(weights@diff,rank,axis=0)[rank]
            near(gain,[m["gain"] for m in row["comparisons"]],"Paired error")
            near(lower,[m["lower"] for m in row["comparisons"]],"Paired bounds")
            check(np.all((gain>.01)&(lower>0))==row["cleared"],"Eligibility changed")
        total+=n
    print(h,total,"forecasts",total*17,"probabilities",len(report["results"])*2*8,"bounds")

if __name__=="__main__":
    verify()
