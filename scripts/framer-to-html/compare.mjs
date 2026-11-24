import { PNG } from "pngjs";

export function pixelDiff(leftBuffer, rightBuffer, { threshold = 10 } = {}) {
  const left = PNG.sync.read(leftBuffer);
  const right = PNG.sync.read(rightBuffer);
  if (left.width !== right.width || left.height !== right.height) {
    throw new Error(`Pixelgrößen unterscheiden sich: ${left.width}x${left.height} vs ${right.width}x${right.height}`);
  }
  const diff = new PNG({ width: left.width, height: left.height });
  let differentPixels = 0;
  for (let index = 0; index < left.data.length; index += 4) {
    const difference = Math.max(
      Math.abs(left.data[index] - right.data[index]),
      Math.abs(left.data[index + 1] - right.data[index + 1]),
      Math.abs(left.data[index + 2] - right.data[index + 2]),
    );
    if (difference > threshold) {
      differentPixels += 1;
      diff.data[index] = 255;
      diff.data[index + 1] = 0;
      diff.data[index + 2] = 0;
      diff.data[index + 3] = 255;
    }
  }
  const totalPixels = left.width * left.height;
  return { differentPixels, totalPixels, ratio: differentPixels / totalPixels, diff: PNG.sync.write(diff) };
}
