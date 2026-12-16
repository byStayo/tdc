// A US-listed global ex-US fund and four separate regions. Never pool the first one.
export const INTERNATIONAL_FUNDS = ["VXUS", "VGK", "VPL", "VWO", "EWC"] as const;
export type InternationalFund = (typeof INTERNATIONAL_FUNDS)[number];
export const INTERNATIONAL_ID = "international-equity-funds";
export const INTERNATIONAL_TREND = "international-etfiq-trends";
export const regionName = ["Total ex-US","Europe","Pacific","Emerging markets","Canada"] as const;
