import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareCaptureSetup } from "./capture-setup.mjs";
import { compareTrackTiming } from "./frame-compare.mjs";
import { buildCaptureJobs } from "./motion-matrix.mjs";
import { writeReport } from "./report.mjs";

export function buildMotionChecks(config) {
  return buildCaptureJobs(config).filter(({ scenario }) => Array.isArray(scenario.verify) && scenario.verify.length > 0);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function alignTrack(track, offsetMs) {
  return { ...track, samples: track.samples.map((sample) => ({ ...sample, t: +(sample.t + offsetMs).toFixed(2) })) };
}

export function compareMotionReports({ config, sourceReport, replicaReport, outputDir, toleranceMs = 80 }) {
  const sourceJobs = new Map(sourceReport.jobs.map((job) => [`${job.viewport}:${job.name}`, job]));
  const replicaJobs = new Map(replicaReport.jobs.map((job) => [`${job.viewport}:${job.name}`, job]));
  const results = [];
  for (const { viewport, scenario } of buildMotionChecks(config)) {
    const key = `${viewport.name}:${scenario.name}`;
    const sourceJob = sourceJobs.get(key);
    const replicaJob = replicaJobs.get(key);
    if (!sourceJob || !replicaJob) {
      results.push({ key, pass: false, error: "Motion-Job fehlt" });
      continue;
    }
    const sourceCapture = readJson(join(sourceJob.dir, "capture.json"));
    const replicaCapture = readJson(join(replicaJob.dir, "capture.json"));
    const sourceTrack = readJson(join(sourceJob.dir, "track.json"));
    const replicaTrack = readJson(join(replicaJob.dir, "track.json"));
    const setupWarnings = compareCaptureSetup(sourceCapture, replicaCapture);
    const checks = [];
    for (const rule of scenario.verify) {
      const allowStatic = scenario.allowStaticViewports?.includes(viewport.name) ?? false;
      const initial = compareTrackTiming(sourceTrack, replicaTrack, rule.selector, rule.property, { toleranceMs, allowStatic });
      const offsetMs = initial.referenceWindow.firstMs === null || initial.cloneWindow.firstMs === null
        ? 0
        : initial.referenceWindow.firstMs - initial.cloneWindow.firstMs;
      const alignedClone = alignTrack(replicaTrack, offsetMs);
      const timing = compareTrackTiming(sourceTrack, alignedClone, rule.selector, rule.property, { toleranceMs, allowStatic });
      checks.push({ ...rule, offsetMs, ...timing });
    }
    results.push({ key, setupWarnings, checks, pass: setupWarnings.length === 0 && checks.every((check) => check.pass) });
  }
  const report = {
    version: 1,
    capturedAt: new Date().toISOString(),
    toleranceMs,
    results,
    pass: results.length > 0 && results.every((result) => result.pass),
  };
  writeReport(join(outputDir, "verification/motion"), report);
  return report;
}
