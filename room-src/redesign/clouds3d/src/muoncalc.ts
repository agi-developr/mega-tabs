// A synthetic physics model, not a survey: flat surface, uniform standard rock, a perfect sphere, sea-level flux.
// Range table: PDG muE_standard_rock (Groom, Mokhov & Striganov 2001). Flux: Guan et al. 2015, arXiv:1509.06176.
// forms-specs/muoncalc.test.ts runs the page's own code against this on 12+ inputs (under 0.1 % apart) and goes red when a constant here is changed.
const M_MU_GEV = 0.1056583755;
const SECONDS_PER_DAY = 86400.0;
const MAX_ZENITH_DEG = 60.0;
const RANGE_T_GEV: number[] = [
    0.01, 0.012, 0.014, 0.017, 0.02, 0.025, 0.03, 0.035, 0.04, 0.045, 0.05,
    0.055, 0.06, 0.07, 0.08, 0.09, 0.1, 0.12, 0.14, 0.17, 0.2, 0.25, 0.3, 0.35,
    0.4, 0.45, 0.5, 0.55, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.4, 1.7, 2, 2.5, 3, 3.5,
    4, 4.5, 5, 5.5, 6, 7, 8, 9, 10, 12, 14, 17, 20, 25, 30, 35, 40, 45, 50, 55,
    60, 70, 80, 90, 100, 120, 140, 170, 200, 250, 300, 350, 400, 450, 500, 550,
    600, 700, 800, 900, 1000, 1200, 1400, 1700, 2000, 2500, 3000, 3500, 4000,
    4500, 5000, 5500, 6000, 7000, 8000, 9000, 1e+04, 1.2e+04, 1.4e+04, 1.7e+04,
    2e+04, 2.5e+04, 3e+04, 3.5e+04, 4e+04, 4.5e+04, 5e+04, 5.5e+04, 6e+04,
    7e+04, 8e+04, 9e+04, 1e+05
];
const RANGE_CSDA_GCM2: number[] = [
    0.84, 1.164, 1.53, 2.152, 2.854, 4.183, 5.687, 7.343, 9.133, 11.04, 13.05,
    15.15, 17.34, 21.92, 26.75, 31.77, 36.95, 47.68, 58.78, 75.88, 93.31,
    122.7, 152.3, 181.9, 211.4, 240.8, 270, 299.1, 327.9, 385.2, 441.8, 497.9,
    553.4, 663.1, 771.2, 930.9, 1088, 1346, 1599, 1848, 2095, 2339, 2581, 2821,
    3059, 3531, 3998, 4461, 4920, 5828, 6724, 8051, 9360, 1.151e+04, 1.362e+04,
    1.571e+04, 1.776e+04, 1.979e+04, 2.18e+04, 2.379e+04, 2.576e+04, 2.963e+04,
    3.343e+04, 3.717e+04, 4.084e+04, 4.801e+04, 5.495e+04, 6.498e+04,
    7.459e+04, 8.978e+04, 1.041e+05, 1.175e+05, 1.302e+05, 1.423e+05,
    1.538e+05, 1.647e+05, 1.752e+05, 1.948e+05, 2.129e+05, 2.297e+05,
    2.453e+05, 2.738e+05, 2.991e+05, 3.325e+05, 3.617e+05, 4.033e+05,
    4.385e+05, 4.69e+05, 4.959e+05, 5.199e+05, 5.416e+05, 5.613e+05, 5.795e+05,
    6.12e+05, 6.403e+05, 6.655e+05, 6.881e+05, 7.274e+05, 7.607e+05, 8.029e+05,
    8.384e+05, 8.871e+05, 9.27e+05, 9.607e+05, 9.899e+05, 1.016e+06, 1.039e+06,
    1.06e+06, 1.079e+06, 1.112e+06, 1.141e+06, 1.167e+06, 1.19e+06
];
const P1 = 0.102573, P2 = -0.068287, P3 = 0.958633, P4 = 0.0407253, P5 = 0.817285;
const SIMPSON_N = 1000, E_MAX_GEV = 1.0e8, IMPACT_SAMPLES = 64;

/** The calculator's inputs. Every one but the target type is a plain number; the page's defaults are in MUON_DEFAULTS. */
export type MuonInputs = { depth_m: number; rho_gcc: number; target_type: "void" | "dense"; target_size_m: number; contrast_gcc: number; target_height_m: number; area_m2: number; efficiency: number; zenith_deg: number; window_half_deg: number; days: number };
export const MUON_DEFAULTS: MuonInputs = { depth_m: 500.0, rho_gcc: 2.65, target_type: "void", target_size_m: 20.0, contrast_gcc: 2.65, target_height_m: 150.0, area_m2: 1.0, efficiency: 0.9, zenith_deg: 0.0, window_half_deg: 4.0, days: 30.0 };

function cosThetaStar(theta: number): number {
  const c = Math.cos(theta);
  const num = c * c + P1 * P1 + P2 * Math.pow(c, P3) + P4 * Math.pow(c, P5);
  const den = 1.0 + P1 * P1 + P2 + P4;
  return Math.sqrt(num / den);
}
function differentialFlux(e: number, theta: number): number {
  const cs = cosThetaStar(theta);
  const base = Math.pow(e * (1.0 + 3.64 / (e * Math.pow(cs, 1.29))), -2.7);
  const pion = 1.0 / (1.0 + 1.1 * e * cs / 115.0);
  const kaon = 0.054 / (1.0 + 1.1 * e * cs / 850.0);
  return 0.14 * base * (pion + kaon) * 1.0e4;
}
function bisect(xs: number[], x: number): number {
  let lo = 0, hi = xs.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
  return lo;
}
export function eMinGev(opacityMwe: number): number {
  const ts = RANGE_T_GEV, rs = RANGE_CSDA_GCM2, x = opacityMwe * 100.0;
  if (x <= rs[0]) return ts[0] * Math.max(x, 0.0) / rs[0] + M_MU_GEV;
  if (x >= rs[rs.length - 1]) throw new Error("opacity above the PDG range table (11.9 kmwe)");
  const i = bisect(rs, x), f = Math.log(x / rs[i]) / Math.log(rs[i + 1] / rs[i]);
  return Math.exp(Math.log(ts[i]) + f * Math.log(ts[i + 1] / ts[i])) + M_MU_GEV;
}
function intensityAbove(e: number, theta: number): number {
  const a = Math.log(e), b = Math.log(E_MAX_GEV), h = (b - a) / SIMPSON_N;
  let total = 0.0;
  for (let k = 0; k <= SIMPSON_N; k++) {
    const ek = Math.exp(a + k * h), w = (k === 0 || k === SIMPSON_N) ? 1.0 : (k % 2 ? 4.0 : 2.0);
    total += w * ek * differentialFlux(ek, theta);
  }
  return total * h / 3.0;
}
const integratedIntensity = (opacityMwe: number, theta: number) => intensityAbove(eMinGev(opacityMwe), theta);

/** The calculator's own refusals, as the page throws them. */
export function validateMuon(p: MuonInputs): void {
  for (const n of ["depth_m", "rho_gcc", "target_size_m", "contrast_gcc", "target_height_m", "area_m2", "efficiency", "window_half_deg", "days"] as const) {
    const v = p[n]; if (!(typeof v === "number" && isFinite(v) && v > 0)) throw new Error(n + " must be > 0");
  }
  if (p.target_type !== "void" && p.target_type !== "dense") throw new Error("target_type must be 'void' or 'dense'");
  if (p.efficiency > 1) throw new Error("efficiency must be <= 1");
  if (!(typeof p.zenith_deg === "number" && p.zenith_deg >= 0 && p.zenith_deg < MAX_ZENITH_DEG)) throw new Error("zenith_deg must be in [0, 60)");
  if (p.window_half_deg > 30) throw new Error("window_half_deg must be <= 30");
  if (p.target_type === "void" && p.contrast_gcc > p.rho_gcc) throw new Error("void contrast cannot exceed rock density");
  const r = p.target_size_m / 2.0;
  if (p.target_height_m - r <= 0) throw new Error("target must be fully above the detector");
  if (p.target_height_m + r >= p.depth_m) throw new Error("target must be fully below the surface");
}

/** Only the numbers the room needs: counts a day and the days to 3 sigma (days_to_3sigma is Infinity when the target changes nothing). */
export function muonCalc(inputs: Partial<MuonInputs>): { counts_per_day_background: number; counts_per_day_target: number; delta_counts_per_day: number; relative_signal: number; days_to_3sigma: number; days_to_5sigma: number } {
  const p: MuonInputs = { ...MUON_DEFAULTS, ...inputs };
  validateMuon(p);
  const theta = p.zenith_deg * Math.PI / 180, delta = p.window_half_deg * Math.PI / 180;
  const cosT = Math.cos(theta), rad = p.target_size_m / 2.0, dist = p.target_height_m / cosT;
  const sign = p.target_type === "void" ? -1.0 : 1.0;
  const pathM = p.depth_m / cosT, x0 = p.rho_gcc * pathM, i0 = integratedIntensity(x0, theta);
  const alpha = Math.asin(rad / dist);
  const omegaBin = 2.0 * Math.PI * (1.0 - Math.cos(delta));
  const frac = Math.min(1.0, (1.0 - Math.cos(alpha)) / (1.0 - Math.cos(delta)));
  const bC = Math.min(rad, dist * Math.tan(delta));
  let iSum = 0.0;
  for (let k = 0; k < IMPACT_SAMPLES; k++) {
    const b = bC * Math.sqrt((k + 0.5) / IMPACT_SAMPLES), chord = 2.0 * Math.sqrt(rad * rad - b * b);
    iSum += integratedIntensity(x0 + sign * p.contrast_gcc * chord, theta);
  }
  const iTarget = iSum / IMPACT_SAMPLES;
  const acc = SECONDS_PER_DAY * p.area_m2 * p.efficiency * cosT * omegaBin;
  const nB = acc * i0, nT = acc * ((1.0 - frac) * i0 + frac * iTarget), dn = nT - nB, rel = dn / nB;
  const daysTo = (z: number) => dn !== 0 ? z * z * nB / (dn * dn) : Infinity;
  // the page's own two warnings that the sliders can reach: the window sees only the middle of the hollow; fewer than 25 counts in `days` days
  const window_narrower = p.window_half_deg < alpha * 180 / Math.PI, few_counts = nB * p.days < 25;
  return { window_narrower, few_counts, counts_per_day_background: nB, counts_per_day_target: nT, delta_counts_per_day: dn, relative_signal: rel, days_to_3sigma: daysTo(3.0), days_to_5sigma: daysTo(5.0) };
}
