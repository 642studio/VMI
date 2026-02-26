export const clamp = (value: number, min = 0, max = 1): number => {
  if (value < min) {
    return min;
  }

  if (value > max) {
    return max;
  }

  return value;
};

export const round = (value: number, decimals = 2): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

export const normalizeWeights = <T extends { [K in keyof T]: number }>(weights: T): T => {
  const keys = Object.keys(weights) as Array<keyof T>;
  const total = keys.reduce((acc, key) => acc + weights[key], 0);

  if (total <= 0) {
    return weights;
  }

  const normalized = {} as T;
  for (const key of keys) {
    normalized[key] = (weights[key] / total) as T[keyof T];
  }
  return normalized;
};

export const softmax = (values: number[]): number[] => {
  const max = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - max));
  const sum = exps.reduce((acc, current) => acc + current, 0);
  return exps.map((value) => value / sum);
};

export const cosineLikeKeywordSimilarity = (a: string, b: string): number => {
  const tokenize = (text: string): string[] =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean);

  const tokensA = tokenize(a);
  const tokensB = tokenize(b);

  if (tokensA.length === 0 || tokensB.length === 0) {
    return 0;
  }

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);

  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) {
      overlap += 1;
    }
  }

  return clamp(overlap / Math.sqrt(setA.size * setB.size));
};
