const SETUP_KEYS = ["viewport", "scale", "fps", "trigger", "duration", "preRoll", "clock", "seed", "gpu", "rafHz", "rate"];

export function compareCaptureSetup(reference, clone) {
  const warnings = [];
  for (const key of SETUP_KEYS) {
    const left = JSON.stringify(reference[key] ?? null);
    const right = JSON.stringify(clone[key] ?? null);
    if (left !== right) warnings.push(`${key}: reference ${left}, clone ${right}`);
  }
  return warnings;
}
