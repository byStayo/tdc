// Shared by the signal serializer and the daily desk. No source readers in the client bundle.
export const CHART_PREFIX="regular-chart-";
export const RETRACEMENT_ZONES=["Beyond the swing","0–23.6%","23.6–38.2%","38.2–50%","50–61.8%","61.8–78.6%","78.6–100%","Fully retraced"] as const;
export const HOUR_SIDES=["Below","Inside","Above"] as const;
