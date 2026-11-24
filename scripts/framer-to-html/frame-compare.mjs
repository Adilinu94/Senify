function valueOf(sample, selector, property) {
  return sample.els[selector]?.[property];
}

function changeSize(previous, current) {
  if (typeof previous === "number" && typeof current === "number") return Math.abs(current - previous);
  return previous === current ? 0 : 1;
}

export function activityCurve(track, selector, property) {
  const values = track.samples.map((sample) => valueOf(sample, selector, property));
  const curve = [0];
  for (let index = 1; index < values.length; index += 1) {
    curve.push(+changeSize(values[index - 1], values[index]).toFixed(4));
  }
  return curve;
}

function motionWindow(track, selector, property) {
  const curve = activityCurve(track, selector, property);
  let first = -1;
  let last = -1;
  curve.forEach((value, index) => {
    if (value <= 0) return;
    if (first < 0) first = index;
    last = index;
  });
  return {
    firstMs: first < 0 ? null : track.samples[first].t,
    lastMs: last < 0 ? null : track.samples[last].t,
    durationMs: first < 0 ? 0 : track.samples[last].t - track.samples[first].t,
  };
}

export function compareTrackTiming(reference, clone, selector, property, { toleranceMs = 80, allowStatic = false } = {}) {
  const referenceWindow = motionWindow(reference, selector, property);
  const cloneWindow = motionWindow(clone, selector, property);
  const missing = referenceWindow.firstMs === null || cloneWindow.firstMs === null;
  if (missing) {
    return {
      referenceWindow,
      cloneWindow,
      timingError: { startMs: null, endMs: null, durationMs: cloneWindow.durationMs - referenceWindow.durationMs },
      maxErrorMs: null,
      pass: allowStatic && referenceWindow.firstMs === null && cloneWindow.firstMs === null,
    };
  }
  const timingError = {
    startMs: cloneWindow.firstMs - referenceWindow.firstMs,
    endMs: cloneWindow.lastMs - referenceWindow.lastMs,
    durationMs: cloneWindow.durationMs - referenceWindow.durationMs,
  };
  const maxError = Math.max(...Object.values(timingError).map(Math.abs), 0);
  return { referenceWindow, cloneWindow, timingError, maxErrorMs: maxError, pass: maxError <= toleranceMs };
}

export function findTimingOffset(reference, clone, { stepMs = 40, maxShiftMs = 800 } = {}) {
  let bestOffset = 0;
  let bestError = Number.POSITIVE_INFINITY;
  for (let offset = -maxShiftMs; offset <= maxShiftMs; offset += stepMs) {
    let error = 0;
    let count = 0;
    for (let index = 0; index < reference.length; index += 1) {
      const cloneIndex = index + offset / stepMs;
      if (cloneIndex < 0 || cloneIndex >= clone.length) continue;
      error += Math.abs(reference[index] - clone[cloneIndex]);
      count += 1;
    }
    if (count === 0) continue;
    error /= count;
    if (error < bestError) {
      bestError = error;
      bestOffset = offset;
    }
  }
  return bestOffset;
}
