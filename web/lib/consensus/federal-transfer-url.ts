export const FEDERAL_RETIREMENT_INDEX = "https://www.frtib.gov/meeting-minutes/";
export const boardMonth = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sept", "Oct", "Nov", "Dec"];
export function federalMinutesURL(year: number, month: number) {
  if (!Number.isInteger(year) || year < 2025 || year >= 2100 || !Number.isInteger(month) || month < 1 || month > 12)
    throw Error("Invalid FRTIB meeting month");
  return `https://www.frtib.gov/meeting_minutes/${year}/${year}${boardMonth[month - 1]}.pdf`;
}
export function federalReviewURL(input: string) {
  const parts = /^https:\/\/www\.frtib\.gov\/pdf\/minutes\/(20\d\d)\/([A-Za-z]{3,4})\/(att[1-9]\d?-(?:[a-zA-Z0-9-]|%20){10,186})\.pdf$/.exec(input);
  if (!parts || ![...boardMonth, "Sep", "Jun", "Jul"].includes(parts[2])) return false;
  const label = parts[3].replace(/%20|-/g, " ").replace(/\s+/g, " ");
  return /^att\d+ FRTIB /i.test(label) && /\bInvestment Program Review\b/i.test(label);
}
export function federalTransferURL(input: string) {
  const m = /^https:\/\/www\.frtib\.gov\/meeting_minutes\/(20\d\d)\/\1([A-Za-z]{3,4})\.pdf$/.exec(input);
  return input === FEDERAL_RETIREMENT_INDEX || !!(m && boardMonth.includes(m[2])) || federalReviewURL(input);
}
