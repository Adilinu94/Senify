import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureMotion } from "./motion-capture.mjs";
import { summarizeMotion } from "./motion.mjs";

export function buildCaptureJobs(config) {
  const jobs = [];
  for (const viewport of config.viewports) {
    for (const scenario of config.motion?.scenarios ?? []) {
      if (scenario.viewports && !scenario.viewports.includes(viewport.name)) continue;
      jobs.push({ viewport, scenario });
    }
  }
  return jobs;
}

export async function captureMatrix({ config, url, outputDir, browser }) {
  const jobs = buildCaptureJobs(config);
  const results = [];
  for (const { viewport, scenario } of jobs) {
    const { name, ...options } = scenario;
    const dir = join(outputDir, `${viewport.name}-${name}`);
    const capture = await captureMotion({
      url,
      outputDir: dir,
      viewport,
      fps: config.motion?.fps ?? 25,
      clock: config.motion?.clock ?? "virtual",
      seed: config.motion?.seed ?? 1,
      browser,
      ...options,
    });
    const track = JSON.parse(readFileSync(join(dir, "track.json"), "utf8"));
    const inspect = JSON.parse(readFileSync(join(dir, "inspect.json"), "utf8"));
    const summary = summarizeMotion(track);
    results.push({
      name,
      viewport: viewport.name,
      dir,
      capture,
      summary,
      emptySelectors: track.selectors.filter((selector) => summary.targets[selector] && !Object.values(summary.targets[selector]).some((property) => property.changed)),
      libraries: inspect.libraries,
    });
  }
  const report = {
    version: 1,
    url,
    capturedAt: new Date().toISOString(),
    jobs: results,
  };
  writeFileSync(join(outputDir, "motion.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}
