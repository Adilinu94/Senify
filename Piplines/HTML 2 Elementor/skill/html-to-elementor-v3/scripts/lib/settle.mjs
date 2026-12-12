/**
 * Animation settle wait for screenshot/geometry measurements.
 *
 * Framer entrance animations (WAAPI/rAF) keep elements offset for
 * ~1s+ after scroll; measuring or shooting mid-animation produces
 * session-dependent variance (chocolate section diffs swung by
 * thousands of pixels between identical runs). Standard protocol:
 * after scrollIntoView/scrollTo, wait until no animation is running
 * (or the timeout hits). Pass this function to page.evaluate:
 *   await page.evaluate(waitForAnimationsSettled, 3000);
 * It must stay self-contained (no outer-scope references) because
 * puppeteer/playwright serialize its source.
 */
export async function waitForAnimationsSettled(timeoutMs = 3000) {
  const doc = globalThis.document;
  if (!doc || typeof doc.getAnimations !== 'function') return 0;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const running = doc.getAnimations().filter(a => a.playState === 'running');
    if (!running.length) break;
    await new Promise(r => setTimeout(r, 60));
  }
  // One extra frame so final styles are painted before measuring.
  await new Promise(r => requestAnimationFrame(r));
  return Date.now() - start;
}
