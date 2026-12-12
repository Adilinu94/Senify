import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkMetrics(report, rules) {
  if (!report?.metrics || !Array.isArray(rules?.pairs) || !rules.pairs.length) {
    throw new Error('Expected report.metrics and a non-empty rules.pairs array');
  }
  let checked = 0;
  const failures = [];
  for (const pair of rules.pairs) {
    if (!pair.source || !pair.target || !Array.isArray(pair.checks) || !pair.checks.length) {
      throw new Error('Each pair needs source, target and non-empty checks');
    }
    for (const check of pair.checks) {
      if (!check.label || !Array.isArray(check.properties) || !check.properties.length) {
        throw new Error('Each check needs a label and non-empty properties');
      }
      for (const property of check.properties) {
        checked++;
        const expected = report.metrics[pair.source]?.[check.label]?.[property];
        const actual = report.metrics[pair.target]?.[check.label]?.[property];
        const tolerance = check.tolerances?.[property] ?? rules.tolerance ?? 1;
        if (!Number.isFinite(tolerance) || tolerance < 0) throw new Error('Tolerance must be finite and non-negative');
        let reason;
        if (expected == null || actual == null) reason = 'missing measurement';
        else if (typeof expected === 'number' && typeof actual === 'number') {
          if (!Number.isFinite(expected) || !Number.isFinite(actual)) reason = 'non-finite measurement';
          else if (Math.abs(expected - actual) > tolerance) reason = 'numeric mismatch';
        } else if (expected !== actual) reason = 'value mismatch';
        if (reason) failures.push({ source: pair.source, target: pair.target, label: check.label, property, expected, actual, tolerance, reason });
      }
    }
  }
  return { passed: failures.length === 0, checked, failures };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node check-metrics.mjs report.json rules.json');
    const result = checkMetrics(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.passed ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
