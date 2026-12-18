// 桥接和超时检测保留宿主时钟，网页脚本单独使用可暂停的时间。
export const previewClock = String.raw`
  const setTimeout = window.setTimeout.bind(window);
  const clearTimeout = window.clearTimeout.bind(window);
  const setInterval = window.setInterval.bind(window);
  const nativeNow = performance.now.bind(performance);
  const NativeDate = Date;
  const systemNow = NativeDate.now.bind(NativeDate);
  let stoppedAt = null, stoppedDate = null, skipped = 0, nextTimer = 1;
  const timers = new Map(), pausedMedia = new Set(), pausedAnimations = new Set();
  const audioContexts = new Set(), pausedContexts = new Set();
  const clockNow = () => (stoppedAt ?? nativeNow()) - skipped;
  const dateNow = () => stoppedDate ?? Math.floor(systemNow() - skipped);
  Object.defineProperty(performance, "now", { value: clockNow, configurable: true });
  window.Date = new Proxy(NativeDate, {
    get(target, key) { return key === "now" ? dateNow : Reflect.get(target, key); },
    construct(target, args, type) { return Reflect.construct(target, args.length ? args : [dateNow()], type); },
    apply() { return new NativeDate(dateNow()).toString(); }
  });

  function armTimer(id, job) {
    if (stoppedAt !== null) return;
    job.native = setTimeout(() => {
      if (!timers.has(id) || stoppedAt !== null) return;
      if (job.repeat) {
        job.due = clockNow() + job.delay;
        armTimer(id, job);
      } else timers.delete(id);
      job.callback.apply(window, job.args);
    }, Math.max(0, job.due - clockNow()));
  }
  function addTimer(callback, delay, args, repeat) {
    if (typeof callback !== "function") return 0;
    const id = nextTimer++;
    delay = Math.max(repeat ? 1 : 0, Number(delay) || 0);
    const job = { callback, delay, args, repeat, due: clockNow() + delay };
    timers.set(id, job);
    armTimer(id, job);
    return id;
  }
  window.setTimeout = (fn, delay, ...args) => addTimer(fn, delay, args, false);
  window.setInterval = (fn, delay, ...args) => addTimer(fn, delay, args, true);
  window.clearInterval = window.clearTimeout = id => {
    const job = timers.get(Number(id));
    if (job) clearTimeout(job.native);
    timers.delete(Number(id));
  };

  function holdMotion() {
    if (stoppedAt === null) return;
    for (const animation of document.getAnimations()) {
      if (animation.playState === "running") {
        animation.pause();
        pausedAnimations.add(animation);
      }
    }
    for (const media of trackedMedia) {
      if (!media.paused && !media.ended) {
        pausedMedia.add(media);
        media.pause();
      }
    }
    for (const ctx of audioContexts) {
      if (ctx.state === "running") {
        pausedContexts.add(ctx);
        ctx.suspend().catch(() => {});
      }
    }
  }

  function pausePreview(paused) {
    if (!isReady || paused === (stoppedAt !== null)) return;
    if (paused) {
      stoppedDate = dateNow();
      stoppedAt = nativeNow();
      for (const job of timers.values()) clearTimeout(job.native);
      for (const entry of rafQueue.values()) disarmFrame(entry);
      holdMotion();
    } else {
      skipped += nativeNow() - stoppedAt;
      stoppedAt = stoppedDate = null;
      for (const [id, job] of timers) armTimer(id, job);
      for (const [id, entry] of rafQueue) armFrame(id, entry);
      for (const anim of pausedAnimations) if (anim.playState === "paused") anim.play();
      for (const media of pausedMedia) if (!media.ended) media.play().catch(() => {});
      for (const ctx of pausedContexts) if (ctx.state !== "closed") ctx.resume().catch(() => {});
      pausedAnimations.clear();
      pausedMedia.clear();
      pausedContexts.clear();
    }
  }
  document.addEventListener("animationstart", holdMotion, true);
  document.addEventListener("transitionstart", holdMotion, true);
`;
