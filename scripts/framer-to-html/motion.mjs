const TRACKED_PROPERTIES = ["x", "y", "w", "h", "opacity", "transform", "clipPath"];

export function summarizeMotion(track) {
  const samples = track.samples ?? [];
  const targets = {};
  for (const selector of track.selectors ?? []) {
    const values = samples.map((sample) => sample.els[selector]).filter(Boolean);
    const target = {};
    for (const property of TRACKED_PROPERTIES) {
      let first = -1;
      let last = -1;
      for (let index = 1; index < values.length; index += 1) {
        if (JSON.stringify(values[index][property]) !== JSON.stringify(values[index - 1][property])) {
          if (first < 0) first = index;
          last = index;
        }
      }
      target[property] = {
        changed: first >= 0,
        firstMs: first >= 0 ? samples[first].t : null,
        lastMs: last >= 0 ? samples[last].t : null,
        from: values[0]?.[property],
        to: values.at(-1)?.[property],
      };
    }
    targets[selector] = target;
  }
  return {
    sampleCount: samples.length,
    timeSpanMs: samples.length > 1 ? samples.at(-1).t - samples[0].t : 0,
    targets,
  };
}
