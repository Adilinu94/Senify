import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { captureMotion } from "../motion-capture.mjs";
import { buildCaptureJobs } from "../motion-matrix.mjs";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "framer-html-motion-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("buildCaptureJobs filtert Szenarien nach Viewport", () => {
  const jobs = buildCaptureJobs({
    viewports: [
      { name: "desktop", width: 1440, height: 900 },
      { name: "mobile", width: 390, height: 844 },
    ],
    motion: {
      scenarios: [
        { name: "load", viewports: ["desktop"] },
        { name: "menu", viewports: ["mobile"] },
        { name: "all", viewports: ["desktop", "mobile"] },
      ],
    },
  });

  assert.deepEqual(jobs.map((job) => `${job.viewport.name}:${job.scenario.name}`), [
    "desktop:load",
    "desktop:all",
    "mobile:menu",
    "mobile:all",
  ]);
});

test("captureMotion nimmt im Echtzeitmodus mehr Track-Samples als Screenshots", async (t) => {
  const dir = tempDir(t);
  const fixture = join(dir, "fixture.html");
  writeFileSync(fixture, '<style>#box{width:100px;height:100px;background:red}</style><div id="box"></div><script>let t=0;function f(){t++;box.style.transform=`translateX(${t}px)`;requestAnimationFrame(f)}f()</script>');
  const outputDir = join(dir, "real");
  const result = await captureMotion({
    url: pathToFileURL(fixture).href,
    outputDir,
    viewport: { width: 320, height: 240 },
    fps: 10,
    duration: 500,
    track: ["#box"],
    trigger: "none",
    clock: "real",
  });

  assert.ok(result.frames >= 5 && result.frames <= 7);
  assert.ok(result.trackSamples > result.frames);
});

test("captureMotion erzeugt mit virtueller Uhr identische Frame-Tracks", async (t) => {
  const dir = tempDir(t);
  const fixture = join(dir, "fixture.html");
  writeFileSync(fixture, `<!doctype html><style>#box{width:100px;height:100px;background:red;opacity:0;transform:translateY(40px)}</style><div id="box"></div><script>const start=performance.now();function tick(){const p=Math.min(1,(performance.now()-start)/500);const box=document.querySelector("#box");box.style.opacity=String(p);box.style.transform=\`translateY(\${40*(1-p)}px)\`;requestAnimationFrame(tick)}requestAnimationFrame(tick)</script>`);
  const options = {
    url: pathToFileURL(fixture).href,
    viewport: { width: 320, height: 240 },
    fps: 10,
    duration: 500,
    track: ["#box"],
    trigger: "none",
    clock: "virtual",
    seed: 1,
  };

  await captureMotion({ ...options, outputDir: join(dir, "first") });
  await captureMotion({ ...options, outputDir: join(dir, "second") });

  const first = JSON.parse(readFileSync(join(dir, "first/track.json"), "utf8"));
  const second = JSON.parse(readFileSync(join(dir, "second/track.json"), "utf8"));
  assert.deepEqual(first, second);
  assert.equal(first.samples.length, 6);
  assert.equal(first.samples.at(-1).els["#box"].opacity, 1);
  assert.equal(first.samples.at(-1).els["#box"].transform, "matrix(1, 0, 0, 1, 0, 0)");
  assert.equal(JSON.parse(readFileSync(join(dir, "first/frames.json"), "utf8")).count, 6);
});
