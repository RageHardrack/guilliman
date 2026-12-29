/**
 * Two-decimal half-up rounding on a scaled value (D8). The naive
 * `Math.round((value + Number.EPSILON) * 100) / 100` fails on binary float
 * artifacts such as 4.975, which scales to 497.49999999999994; adding a tiny
 * scaled epsilon before `Math.round` gives true half-up rounding.
 */
export function round2(value: number): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(value) * 100 + 1e-9)) / 100;
}
