// Today's date for every model call, and past dates marked as ENDED (never a bare "until").
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function isPast(date) {
  return !!date && date < today();
}
/** "until 2027-03-01 (active)" or "ENDED on 2026-10-01 (that date has passed; today is …)" */
export function untilText(date) {
  if (!date) return "no end date";
  if (isPast(date)) return `ENDED on ${date} (that date has passed; today is ${today()}) — no longer in force`;
  return `in force until ${date}`;
}
