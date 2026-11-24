import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function writeReport(dir, report) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "report.json");
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return path;
}
