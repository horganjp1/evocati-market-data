// Builds equal-weight life science stock indices from Yahoo Finance daily adjusted closes.
// Usage: node build.mjs out.json   (needs network access to query1.finance.yahoo.com)
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const START = "2015-12-31"; // base date: every index = 100 at this close
const P1 = 1451000000, P2 = Math.floor(Date.now() / 1000) + 86400;
const IDX = {
  pharma: "LLY MRK PFE ABBV JNJ BMY AMGN GILD REGN AZN NVS SNY NVO GSK TAK TEVA RHHBY BAYN.DE CSL.AX",
  consolidators: "A WAT MTD AVTR TMO DHR",
  advtools: "BRKR ILMN TXG TWST RVTY AZTA BIO CTKB",
  bioprocess: "RGEN LONN.SW WST STVN GXI.DE",
  cgt: "MXCT OXB.L CYRX MRVI CDXS",
  dx: "BLLN CAI CDNA GH NTRA DGX LH TEM IDXX 6869.T QGEN BIM.PA DIA.MI 4544.T HAE MYGN",
  cro: "CRL FTRE ICLR MEDP IQV",
  xbi: "XBI",
  rsp: "RSP",
};
const NOTBEFORE = { FTRE: "2023-07-03" }; // Fortrea regular-way trading after Labcorp spin
const FX = { CHF: "CHFUSD=X", EUR: "EURUSD=X", AUD: "AUDUSD=X", GBp: "GBPUSD=X", GBP: "GBPUSD=X", JPY: "JPYUSD=X", USD: null };

const syms = [...new Set(Object.values(IDX).join(" ").split(" ").concat(["CHFUSD=X", "EURUSD=X", "AUDUSD=X", "GBPUSD=X", "JPYUSD=X"]))];
const D = {}, missing = [];
for (const s of syms) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?period1=${P1}&period2=${P2}&interval=1d&events=div,split`;
    const r = await (await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } })).json();
    const x = r.chart.result[0];
    const ac = (x.indicators.adjclose && x.indicators.adjclose[0].adjclose) || x.indicators.quote[0].close;
    const cl = x.indicators.quote[0].close;
    const m = {}, c = [];
    (x.timestamp || []).forEach((t, i) => {
      const d = new Date((t + x.meta.gmtoffset) * 1000).toISOString().slice(0, 10);
      if (ac[i] != null && ac[i] > 0) m[d] = ac[i];
      if (cl[i] != null && cl[i] > 0) c.push([d, cl[i]]);
    });
    D[s] = { cur: x.meta.currency, m, c };
  } catch (e) { missing.push(s); }
}
if (!D.XBI) throw new Error("No data for XBI: is query1.finance.yahoo.com reachable?");

// US trading calendar; non-US prices and FX carried forward to each US date, converted to USD
const dates = Object.keys(D.XBI.m).filter((d) => d >= START).sort();
const P = {};
for (const s in D) {
  if (s.includes("=X")) continue;
  const f = FX[D[s].cur], sd = Object.keys(D[s].m).sort(), fd = f ? Object.keys(D[f].m).sort() : null;
  let i = 0, j = 0, lp = null, lf = 1;
  P[s] = dates.map((d) => {
    while (i < sd.length && sd[i] <= d) { lp = D[s].m[sd[i]]; i++; }
    if (f) while (j < fd.length && fd[j] <= d) { lf = D[f].m[fd[j]]; j++; }
    return lp == null || (NOTBEFORE[s] && d < NOTBEFORE[s]) ? null : lp * lf;
  });
}

// Equal weight, reset each quarter; a stock joins (and weights reset) on its first trading day
const R = {};
for (const [name, str] of Object.entries(IDX)) {
  const mem = str.split(" ").filter((s) => P[s]);
  let V = 100, u = {}, key = "";
  R[name] = dates.map((d, k) => {
    if (k > 0) { let v = 0; for (const s in u) v += u[s] * (P[s][k] ?? P[s][k - 1]); V = v; }
    const cur = mem.filter((s) => P[s][k] != null), kk = cur.join();
    const q = k === 0 || (dates[k - 1].slice(5, 7) !== d.slice(5, 7) && ["01", "04", "07", "10"].includes(d.slice(5, 7)));
    if (q || kk !== key) { u = {}; for (const s of cur) u[s] = V / cur.length / P[s][k]; key = kk; }
    return V;
  });
}

// Weekly rows (last trading day of each week) plus the latest close
const wk = dates.map((_, k) => k).filter((k) => {
  if (k === 0 || k === dates.length - 1) return true;
  const a = new Date(dates[k]), b = new Date(dates[k + 1]);
  return b.getUTCDay() <= a.getUTCDay() || b - a > 4 * 864e5;
});
const columns = ["date", ...Object.keys(IDX)];
const data = wk.map((k) => [dates[k], ...Object.keys(IDX).map((n) => Math.round(R[n][k] * 10) / 10)]);
const self = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
const meta = [
  { label: "build.mjs", value: self, type: "code", lang: "javascript" },
  { label: "Input", value: "Yahoo Finance daily adjusted closes (dividends reinvested), USD" },
  { label: "Latest close", value: dates[dates.length - 1] },
];
if (missing.length) meta.push({ label: "Tickers with no data", value: missing.join(", ") });
fs.writeFileSync(process.argv[2] || "indices.json", JSON.stringify({ columns, data, meta }));

// Stock-level share price moves (plain closes, trading currency) to the latest close
const NAMES = {LLY:"Eli Lilly",MRK:"Merck & Co.",PFE:"Pfizer",ABBV:"AbbVie",JNJ:"Johnson & Johnson",BMY:"Bristol Myers Squibb",AMGN:"Amgen",GILD:"Gilead Sciences",REGN:"Regeneron",AZN:"AstraZeneca",NVS:"Novartis",SNY:"Sanofi",NVO:"Novo Nordisk",GSK:"GSK",TAK:"Takeda",TEVA:"Teva",RHHBY:"Roche","BAYN.DE":"Bayer","CSL.AX":"CSL",A:"Agilent",WAT:"Waters",MTD:"Mettler-Toledo",AVTR:"Avantor",TMO:"Thermo Fisher",DHR:"Danaher",BRKR:"Bruker",ILMN:"Illumina",TXG:"10x Genomics",TWST:"Twist Bioscience",RVTY:"Revvity",AZTA:"Azenta",BIO:"Bio-Rad",CTKB:"Cytek Biosciences",RGEN:"Repligen","LONN.SW":"Lonza",WST:"West Pharmaceutical",STVN:"Stevanato","GXI.DE":"Gerresheimer",MXCT:"MaxCyte","OXB.L":"Oxford Biomedica",CYRX:"Cryoport",MRVI:"Maravai",CDXS:"Codexis",BLLN:"BillionToOne",CAI:"Caris Life Sciences",CDNA:"CareDx",GH:"Guardant Health",NTRA:"Natera",DGX:"Quest Diagnostics",LH:"Labcorp",TEM:"Tempus AI",IDXX:"IDEXX Laboratories","6869.T":"Sysmex",QGEN:"QIAGEN","BIM.PA":"bioMérieux","DIA.MI":"DiaSorin","4544.T":"H.U. Group (formerly Miraca)",HAE:"Haemonetics",MYGN:"Myriad Genetics",CRL:"Charles River",FTRE:"Fortrea",ICLR:"ICON",MEDP:"Medpace",IQV:"IQVIA"};
const srows = [];
for (const [ix, str] of Object.entries(IDX)) {
  if (ix === "xbi" || ix === "rsp") continue;
  for (const s of str.split(" ")) {
    if (!D[s] || !D[s].c.length) continue;
    const c = D[s].c, [ld, lp] = c[c.length - 1];
    const before = (shift) => { const t = new Date(ld + "T00:00:00Z"); shift(t); const ds = t.toISOString().slice(0, 10); let v = null; for (const p of c) if (p[0] <= ds) v = p[1]; return v; };
    const pc = (a) => (a == null ? null : Math.round((lp / a - 1) * 1000) / 10);
    srows.push([ix, s, NAMES[s] || s, D[s].cur, Math.round(lp * 100) / 100, ld,
      pc(c.length > 1 ? c[c.length - 2][1] : null),
      pc(before((t) => t.setUTCDate(t.getUTCDate() - 7))),
      pc(before((t) => t.setUTCMonth(t.getUTCMonth() - 1))),
      pc(before((t) => t.setUTCFullYear(t.getUTCFullYear() - 1))),
      pc(before((t) => t.setUTCFullYear(t.getUTCFullYear() - 5))),
      pc(before((t) => t.setUTCFullYear(t.getUTCFullYear() - 10)))]);
  }
}
fs.writeFileSync(process.argv[3] || "stocks.json", JSON.stringify({
  columns: ["index", "ticker", "company", "currency", "price", "asOf", "d1", "w1", "m1", "y1", "y5", "y10"],
  data: srows,
  meta: [{ label: "build.mjs", value: self, type: "code", lang: "javascript" },
    { label: "Input", value: "Yahoo Finance daily closes (not dividend-adjusted), in each stock's trading currency. Oxford Biomedica is in pence." },
    { label: "Method", value: "Change from the close on or before 1 day (previous trading day), 7 calendar days, 1 month, 1, 5 and 10 years before the latest close; blank where the stock wasn't listed then. Azenta's history before 2021 is Brooks Automation's." }],
}));
console.log("rows", data.length, "latest", dates[dates.length - 1], "missing", missing.join(",") || "none");
