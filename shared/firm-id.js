// Czech business IDs of a firm as a client.
// IČO: 8 digits, the last one a check digit (weights 8…2, mod 11). Older ones are often written without the leading zeros.
// The same check runs in the app (src/app/app.js) before it asks ARES.
export function icoNorm(v) {
  const d = String(v == null ? "" : v).replace(/\s+/g, "");
  return /^\d{1,8}$/.test(d) ? d.padStart(8, "0") : d;
}
export function icoValid(ico) {
  if (!/^\d{8}$/.test(ico)) return false;
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(ico[i]) * (8 - i);
  return (11 - sum % 11) % 10 === Number(ico[7]);
}
// DIČ: country code + 2–12 letters or digits (in Czechia CZ + 8–10 digits)
export function dicNorm(v) {
  return String(v == null ? "" : v).replace(/\s+/g, "").toUpperCase();
}
export const dicValid = (dic) => /^[A-Z]{2}[0-9A-Z]{2,12}$/.test(dic);
