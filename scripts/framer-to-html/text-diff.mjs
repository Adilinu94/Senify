export function textMultiset(text) {
  const counts = new Map();
  for (const token of String(text).replace(/\s+/g, " ").trim().split(" ").filter(Boolean)) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}

export function diffTextMultiset(reference, clone) {
  const missing = [];
  const extra = [];
  for (const [token, count] of reference) {
    const difference = count - (clone.get(token) ?? 0);
    if (difference > 0) missing.push([token, difference]);
  }
  for (const [token, count] of clone) {
    const difference = count - (reference.get(token) ?? 0);
    if (difference > 0) extra.push([token, difference]);
  }
  return { missing, extra };
}
