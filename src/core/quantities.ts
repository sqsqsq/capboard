export function toHundredths(value: number): number | undefined {
  if (!Number.isFinite(value) || !/^-?\d+(\.\d{1,2})?$/.test(String(value))) return undefined;
  const result = Math.round(value * 100);
  return Number.isSafeInteger(result) ? result : undefined;
}

export function largestRemainder(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((acc, weight) => acc + BigInt(weight), 0n);
  if (sum === 0n) return weights.map(() => 0);
  const portions = weights.map((weight, index) => {
    const weighted = BigInt(total) * BigInt(weight);
    return { index, amount: Number(weighted / sum), remainder: weighted % sum };
  });
  const missing = total - portions.reduce((acc, portion) => acc + portion.amount, 0);
  const byRemainder = [...portions].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (const portion of byRemainder.slice(0, missing)) portion.amount++;
  return portions.map(({ amount }) => amount);
}

export function splitDays(total: number, days: number): number[] {
  return largestRemainder(total, Array<number>(days).fill(1));
}
