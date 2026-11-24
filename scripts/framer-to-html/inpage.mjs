/* global self, performance, Event, AnimationTimeline, document, MessageChannel, getComputedStyle, window, requestAnimationFrame */
// Virtual clock adapted from Reanimate by Niaz Morshed (MIT); license in vendor/reanimate-LICENSE.
export function installVirtualClock(CFG) {
  const w = self;
  if (w.__mcClock) return;
  if (CFG.seed !== null && CFG.seed !== undefined) {
    let s = CFG.seed >>> 0 || 1;
    Math.random = function random() {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  if (!CFG.virtual) {
    w.__mcClock = { virtual: false, seed: CFG.seed };
    return;
  }
  const N = {
    setTimeout: w.setTimeout.bind(w), clearTimeout: w.clearTimeout.bind(w),
    raf: w.requestAnimationFrame.bind(w), caf: w.cancelAnimationFrame.bind(w),
    perfNow: performance.now.bind(performance), dateNow: Date.now, Date: Date,
  };
  const tsDesc = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp");
  const tlDesc = w.AnimationTimeline && Object.getOwnPropertyDescriptor(AnimationTimeline.prototype, "currentTime");
  const st = {
    frozen: false, now: 0, dateOffset: N.dateNow() - N.perfNow(), nextId: 1, seq: 0, nesting: 0,
    timers: new Map(), rafs: new Map(), tick: 1000 / (CFG.rafHz || 60), nextTick: 0,
    anims: new Map(), frames: 0, startedAt: null, keeper: 0, hist: [],
  };
  const now = () => (st.frozen ? st.now : N.perfNow());
  function call(cb, args) {
    try {
      if (typeof cb === "string") (0, eval)(cb);
      else if (typeof cb === "function") cb.apply(w, args);
    } catch (error) {
      N.setTimeout(() => { throw error; });
    }
  }
  function arm(timer) {
    timer.native = N.setTimeout(() => { if (st.timers.get(timer.id) === timer && !st.frozen) fire(timer); }, Math.max(0, timer.due - N.perfNow()));
  }
  function addTimer(cb, delay, args, interval) {
    const id = st.nextId++;
    const nesting = st.nesting + 1;
    let duration = Math.max(0, Number(delay) || 0);
    if (nesting > 5 || interval) duration = Math.max(duration, nesting > 5 ? 4 : 1);
    const timer = { id, cb, args, delay: duration, interval, due: now() + duration, seq: st.seq++, nesting, native: null };
    st.timers.set(id, timer);
    if (!st.frozen) arm(timer);
    return id;
  }
  function fire(timer) {
    if (timer.interval) {
      timer.due = (st.frozen ? timer.due : N.perfNow()) + timer.delay;
      timer.seq = st.seq++;
      if (!st.frozen) arm(timer);
    } else st.timers.delete(timer.id);
    const previous = st.nesting;
    st.nesting = timer.nesting;
    call(timer.cb, timer.args);
    st.nesting = previous;
  }
  function clearTimer(id) {
    const timer = st.timers.get(id);
    if (!timer) return;
    if (timer.native !== null) N.clearTimeout(timer.native);
    st.timers.delete(id);
  }
  w.setTimeout = function setTimeout(cb, delay, ...args) { return addTimer(cb, delay, args, false); };
  w.setInterval = function setInterval(cb, delay, ...args) { return addTimer(cb, delay, args, true); };
  w.clearTimeout = function clearTimeout(id) { clearTimer(id); };
  w.clearInterval = function clearInterval(id) { clearTimer(id); };
  w.requestIdleCallback = function requestIdleCallback(cb, opts) {
    return addTimer(() => cb({ didTimeout: false, timeRemaining: () => 10 }), Math.min(50, (opts && opts.timeout) || 1), [], false);
  };
  w.cancelIdleCallback = function cancelIdleCallback(id) { clearTimer(id); };
  w.requestAnimationFrame = function requestAnimationFrame(cb) {
    const id = st.nextId++;
    const frame = { cb, native: null };
    if (!st.frozen) frame.native = N.raf((timestamp) => { if (st.rafs.get(id) === frame) { st.rafs.delete(id); call(cb, [timestamp]); } });
    st.rafs.set(id, frame);
    return id;
  };
  w.cancelAnimationFrame = function cancelAnimationFrame(id) {
    const frame = st.rafs.get(id);
    if (!frame) return;
    if (frame.native !== null) N.caf(frame.native);
    st.rafs.delete(id);
  };
  function syncAnims() {
    let list;
    try { list = document.getAnimations(); } catch { return; }
    for (const animation of list) {
      if (animation.timeline && animation.timeline !== document.timeline) continue;
      let record = st.anims.get(animation);
      if (!record || animation.playState === "running") {
        if (!record && animation.playState !== "running") continue;
        record = { base: animation.currentTime || 0, v0: st.now };
        st.anims.set(animation, record);
        try { animation.pause(); } catch { continue; }
      }
      if (!st.frozen) continue;
      const rate = animation.playbackRate || 1;
      const time = record.base + (st.now - record.v0) * rate;
      let end = Infinity;
      try { end = animation.effect ? animation.effect.getComputedTiming().endTime : Infinity; } catch { /* ignored */ }
      if ((rate > 0 && time >= end) || (rate < 0 && time <= 0)) {
        st.anims.delete(animation);
        try { animation.finish(); } catch { /* ignored */ }
        continue;
      }
      try { animation.currentTime = time; } catch { /* ignored */ }
    }
  }
  function runFrame(timestamp) {
    st.frames++;
    syncAnims();
    const due = [...st.rafs.entries()];
    st.rafs.clear();
    for (const [, frame] of due) call(frame.cb, [timestamp]);
  }
  performance.now = function performanceNow() { return now(); };
  function VDate(...args) {
    if (!new.target) return new N.Date(st.dateOffset + now()).toString();
    return args.length ? new N.Date(...args) : new N.Date(st.frozen ? st.dateOffset + st.now : N.dateNow());
  }
  VDate.prototype = N.Date.prototype;
  VDate.now = () => (st.frozen ? Math.round(st.dateOffset + st.now) : N.dateNow());
  VDate.parse = N.Date.parse;
  VDate.UTC = N.Date.UTC;
  Object.defineProperty(VDate.prototype, "constructor", { value: VDate, writable: true, configurable: true });
  w.Date = VDate;
  if (tsDesc && tsDesc.get) Object.defineProperty(Event.prototype, "timeStamp", { configurable: true, get() { return st.frozen ? st.now : tsDesc.get.call(this); } });
  if (tlDesc && tlDesc.get) Object.defineProperty(AnimationTimeline.prototype, "currentTime", { configurable: true, get() { return st.frozen && this === document.timeline ? st.now : tlDesc.get.call(this); } });
  const channel = new MessageChannel();
  const waiting = [];
  channel.port1.onmessage = () => { const resolve = waiting.shift(); if (resolve) resolve(); };
  const yieldTask = () => new Promise((resolve) => { waiting.push(resolve); channel.port2.postMessage(0); });
  function freeze() {
    if (st.frozen) return st.now;
    st.now = N.perfNow();
    st.frozen = true;
    st.nextTick = st.now + st.tick;
    for (const timer of st.timers.values()) if (timer.native !== null) { N.clearTimeout(timer.native); timer.native = null; }
    for (const frame of st.rafs.values()) if (frame.native !== null) { N.caf(frame.native); frame.native = null; }
    syncAnims();
    keeper();
    return st.now;
  }
  function keeper() { if (!st.frozen) return; syncAnims(); st.keeper = N.raf(keeper); }
  async function advance(ms) {
    if (!st.frozen) freeze();
    if (st.startedAt === null) st.startedAt = st.now;
    N.caf(st.keeper);
    const target = st.now + Math.max(0, ms);
    for (let guard = 0; guard < 200000; guard += 1) {
      let next = null;
      for (const timer of st.timers.values()) {
        if (!next || timer.due < next.due || (timer.due === next.due && timer.seq < next.seq)) next = timer;
      }
      const nextAt = Math.min(next ? next.due : Infinity, st.nextTick);
      if (nextAt > target) break;
      if (next && next.due <= st.nextTick) { st.now = Math.max(st.now, next.due); fire(next); }
      else { st.now = st.nextTick; st.nextTick += st.tick; runFrame(st.now); }
      await yieldTask();
    }
    st.now = target;
    syncAnims();
    keeper();
    if (st.hist.length < 20000) st.hist.push([N.perfNow(), st.now]);
    return st.now;
  }
  w.__mcClock = {
    virtual: true,
    seed: CFG.seed,
    freeze,
    advance,
    history: () => st.hist,
    now: () => now(),
    state: () => ({ frozen: st.frozen, now: st.now, timers: st.timers.size, rafs: st.rafs.size, frames: st.frames, animations: st.anims.size }),
  };
  if (CFG.freezeAtStart) freeze();
}

export function installMotionTracker(options) {
  const selectors = Array.isArray(options) ? options : options.selectors;
  const tracker = {
    samples: [],
    sampleNow() {
      const values = {};
      for (const selector of selectors) {
        let element = null;
        try { element = document.querySelector(selector); } catch { /* ignored */ }
        if (!element) { values[selector] = null; continue; }
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        values[selector] = {
          x: +rect.x.toFixed(2), y: +rect.y.toFixed(2), w: +rect.width.toFixed(2), h: +rect.height.toFixed(2),
          opacity: +Number(style.opacity).toFixed(3), transform: style.transform,
          clipPath: style.clipPath === "none" ? undefined : style.clipPath,
        };
      }
      tracker.samples.push({ t: performance.now(), scrollY: window.scrollY, els: values });
    },
  };
  window.__framerHtmlMotion = tracker;
  if (!Array.isArray(options) && options.auto) {
    const loop = () => {
      tracker.sampleNow();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
