// Per-fund historical exposure comparison. We cannot infer the holder of
// either side of a trade. Only the relative place within the fund is used.
export type ExposureDay={date:string;callOi:number;putOi:number;contracts:number;netDelta:number};

export function exposureDay(value:unknown):ExposureDay {
  const row=value as ExposureDay;
  if(!row || typeof row.date!=="string" || !/^\d{4}-\d\d-\d\d$/.test(row.date) ||
      !Number.isFinite(Date.parse(row.date)) || new Date(row.date).toISOString().slice(0,10)!==row.date ||
      ![row.callOi,row.putOi,row.contracts].every(n=>Number.isSafeInteger(n)&&n>0) ||
      !Number.isSafeInteger(row.callOi+row.putOi) || !Number.isFinite(row.netDelta))
    throw Error("Missing option exposure, interest, contract count or date");
  const {date,callOi,putOi,contracts,netDelta}=row;
  return {date,callOi,putOi,contracts,netDelta};
}

export function exposureRank(rows:ExposureDay[]):[number,number] {
  if(rows.length!==21 || rows.some((r,i)=>i>0 && rows[i-1].date>=r.date))
    throw Error("The exposure comparison needs 21 ordered sessions");
  const points=rows.map(exposureDay);
  function rank(field:"netDelta"|"callOi") {
    const ratios=points.map(r=>r[field]/(r.callOi+r.putOi));
    const last=ratios.pop()!;
    return ratios.reduce((sum,x)=>sum+Math.sign(last-x),0)/20;
  }
  return [rank("callOi"),rank("netDelta")];
}
