/* Probability and Statistics tests reuse the Combinatorics harness and add
   independent numerics: Simpson integration, an exact rational check helper
   and summary statistics. */
export * from '../combinatorics/harness.mjs';

/** Composite Simpson on [a, b] with n (even) panels. */
export function simpson(f, a, b, n = 2000) {
    const h = (b - a) / n;
    let s = f(a) + f(b);
    for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * f(a + i * h);
    return (s * h) / 3;
}
export const normalPdf = (x, mu = 0, sd = 1) => Math.exp(-((x - mu) ** 2) / (2 * sd * sd)) / (sd * Math.sqrt(2 * Math.PI));
/** Φ by integrating the density from −12σ — independent of any erf approximation. */
export const normalCdfNumeric = (x, mu = 0, sd = 1) => simpson((t) => normalPdf(t, mu, sd), mu - 12 * sd, x, 4000);
export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const variance = (xs) => { const m = mean(xs); return xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length; };
export const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
