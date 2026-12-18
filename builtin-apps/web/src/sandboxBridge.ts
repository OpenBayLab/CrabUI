import { previewClock } from "./previewClock";
import { domInspector } from "./domInspector";
export interface WebLogEntry {
  level: "log" | "info" | "warn" | "error" | "debug";
  text: string;
  timestamp: string;
}

export interface WebRuntimeErrorEntry {
  kind: "script" | "promise" | "resource" | "console";
  message: string;
  timestamp: string;
}

export interface WebCspViolationEntry {
  directive: string;
  blocked_uri: string;
  timestamp: string;
}

export interface WebCanvasSummary {
  count: number;
  width: number;
  height: number;
  context_type: string | null;
}

export interface WebInspectSnapshot {
  ready: boolean;
  title: string;
  viewport: {
    width: number;
    height: number;
  };
  canvas: WebCanvasSummary;
  fps: number;
  logs: WebLogEntry[];
  error_count: number;
  errors: WebRuntimeErrorEntry[];
  csp_violations: WebCspViolationEntry[];
}

export interface WebTelemetryHeartbeat {
  ready: boolean;
  title: string;
  viewportWidth: number;
  viewportHeight: number;
  canvasCount: number;
  canvasWidth: number;
  canvasHeight: number;
  contextType: string | null;
  fps: number;
  errorCount: number;
}

export interface WebInteractAction {
  type:
    | "key"
    | "keydown"
    | "keyup"
    | "click"
    | "click_selector"
    | "drag"
    | "wheel"
    | "wait_ms"
    | "wait";
  key?: string;
  code?: string;
  hold_ms?: number;
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
  x?: number;
  y?: number;
  from_x?: number;
  from_y?: number;
  to_x?: number;
  to_y?: number;
  steps?: number;
  duration_ms?: number;
  button?: number;
  selector?: string;
  delta_x?: number;
  delta_y?: number;
  ms?: number;
}

export interface WebInteractResult {
  executed: number;
  viewport: { width: number; height: number };
  error_count: number;
}

export interface WebScreenshotPayload {
  base64: string;
  width: number;
  height: number;
  error_count: number;
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildPreloadBridgeScript(params: {
  nonce: string;
  parentOrigin: string;
  initialMuted: boolean;
  initialVolume: number;
  initialFrozen: boolean;
}): string {
  const cfgJson = JSON.stringify({
    nonce: params.nonce,
    parentOrigin: params.parentOrigin,
    muted: params.initialMuted,
    volume: params.initialVolume,
    frozen: params.initialFrozen,
  }).replace(/</g, "\\u003c");

  return `(function(){
  var CFG = ${cfgJson};
  var isReady = false;
  var isFrozen = Boolean(CFG.frozen);
  var audioMuted = Boolean(CFG.muted);
  var audioVolume = typeof CFG.volume === "number" ? CFG.volume : 76;

  var MAX_LOGS = 500;
  var logs = [];
  var errors = [];
  var cspViolations = [];
  var heldKeys = new Map();
  var canvasCtxMap = new WeakMap();
  var trackedMedia = new Set();
  var masterGains = new Set();

  ${previewClock}
  ${domInspector}

  function nowIso() {
    return new Date().toISOString();
  }

  function postToParent(kind, payload, reqId) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          __crabui_web_bridge__: true,
          nonce: CFG.nonce,
          kind: kind,
          reqId: reqId || null,
          payload: payload
        }, CFG.parentOrigin);
      }
    } catch (_e) {}
  }

  function formatArg(val) {
    if (typeof val === "string") return val;
    if (val instanceof Error) return val.stack || (val.name + ": " + val.message);
    if (val === null || val === undefined || typeof val === "number" || typeof val === "boolean" || typeof val === "bigint") {
      return String(val);
    }
    try {
      var seen = new WeakSet();
      return JSON.stringify(val, function(_k, v) {
        if (v && typeof v === "object") {
          if (seen.has(v)) return "[Circular]";
          seen.add(v);
        }
        return v;
      });
    } catch (_e) {
      return Object.prototype.toString.call(val);
    }
  }

  function pushLog(level, text) {
    if (logs.length >= MAX_LOGS) logs.shift();
    logs.push({ level: level, text: text, timestamp: nowIso() });
  }

  function pushRuntimeError(kind, message) {
    if (errors.length >= MAX_LOGS) errors.shift();
    errors.push({ kind: kind, message: message, timestamp: nowIso() });
    scheduleHeartbeat();
  }

  // WebGL 默认在帧合成后清空绘图缓冲，必须在页面任何脚本创建上下文前注入 preserveDrawingBuffer: true，否则前后台截屏会读到全黑帧
  if (typeof HTMLCanvasElement !== "undefined" && HTMLCanvasElement.prototype.getContext) {
    var origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(contextType, contextAttributes) {
      var kind = String(contextType || "");
      var nextAttrs = contextAttributes;
      if (kind === "webgl" || kind === "webgl2" || kind === "experimental-webgl") {
        nextAttrs = Object.assign(
          {},
          contextAttributes && typeof contextAttributes === "object" ? contextAttributes : {},
          { preserveDrawingBuffer: true }
        );
      }
      var ctx = origGetContext.call(this, contextType, nextAttrs);
      if (ctx && !canvasCtxMap.has(this)) {
        canvasCtxMap.set(this, kind);
      }
      return ctx;
    };
  }

  // Three.js OrbitControls 等库在 pointerdown 内调用 setPointerCapture(pointerId)，Chromium 对合成 PointerEvent 会抛 NotFoundError 中断拖拽绑定
  if (typeof Element !== "undefined") {
    var origSetPC = Element.prototype.setPointerCapture;
    var origRelPC = Element.prototype.releasePointerCapture;
    if (origSetPC) {
      Element.prototype.setPointerCapture = function(pointerId) {
        try {
          return origSetPC.call(this, pointerId);
        } catch (err) {
          if (err && err.name === "NotFoundError") return;
          throw err;
        }
      };
    }
    if (origRelPC) {
      Element.prototype.releasePointerCapture = function(pointerId) {
        try {
          return origRelPC.call(this, pointerId);
        } catch (err) {
          if (err && err.name === "NotFoundError") return;
          throw err;
        }
      };
    }
  }

  function computeEffectiveGain() {
    if (audioMuted || audioVolume <= 0) return 0;
    return Math.max(0, Math.min(1, audioVolume / 100));
  }

  function syncMediaElementAudio(el) {
    if (!el) return;
    try {
      el.muted = audioMuted || audioVolume <= 0;
      el.volume = Math.max(0, Math.min(1, audioVolume / 100));
    } catch (_e) {}
  }

  function applyAudioStateAll() {
    var gainVal = computeEffectiveGain();
    if (typeof document !== "undefined" && document.querySelectorAll) {
      var domMedia = document.querySelectorAll("audio, video");
      for (var i = 0; i < domMedia.length; i++) {
        trackedMedia.add(domMedia[i]);
      }
    }
    trackedMedia.forEach(function(el) {
      syncMediaElementAudio(el);
    });
    masterGains.forEach(function(gainNode) {
      try {
        gainNode.gain.value = gainVal;
      } catch (_e) {}
    });
  }

  // 匿名 null 源子帧加载 /stream/* 图片或媒体绘制到 Canvas 时，缺省 no-cors 会污染画布导致 toDataURL 抛 SecurityError，需默认开启 anonymous CORS
  if (typeof Document !== "undefined" && Document.prototype.createElement) {
    var origCreateElement = Document.prototype.createElement;
    Document.prototype.createElement = function(tagName, options) {
      var el = origCreateElement.call(this, tagName, options);
      var lower = String(tagName || "").toLowerCase();
      if (lower === "img" || lower === "audio" || lower === "video") {
        try {
          if (!el.getAttribute("crossorigin")) {
            el.crossOrigin = "anonymous";
          }
        } catch (_e) {}
      }
      if (lower === "audio" || lower === "video") {
        trackedMedia.add(el);
        syncMediaElementAudio(el);
      }
      return el;
    };
  }

  if (typeof Document !== "undefined" && Document.prototype.createElementNS) {
    var origCreateElementNS = Document.prototype.createElementNS;
    Document.prototype.createElementNS = function(ns, qualifiedName, options) {
      var el = origCreateElementNS.call(this, ns, qualifiedName, options);
      var lower = String(qualifiedName || "").toLowerCase();
      if (lower === "img" || lower === "audio" || lower === "video") {
        try {
          if (el && typeof el.setAttribute === "function" && !el.getAttribute("crossorigin")) {
            el.crossOrigin = "anonymous";
          }
        } catch (_e) {}
      }
      if (lower === "audio" || lower === "video") {
        trackedMedia.add(el);
        syncMediaElementAudio(el);
      }
      return el;
    };
  }

  if (typeof window.Image === "function") {
    var NativeImage = window.Image;
    var WrappedImage = function(width, height) {
      var img = arguments.length === 0
        ? new NativeImage()
        : arguments.length === 1
          ? new NativeImage(width)
          : new NativeImage(width, height);
      img.crossOrigin = "anonymous";
      return img;
    };
    WrappedImage.prototype = NativeImage.prototype;
    window.Image = WrappedImage;
  }

  if (typeof window.Audio === "function") {
    var NativeAudio = window.Audio;
    var WrappedAudio = function(src) {
      var aud = arguments.length === 0 ? new NativeAudio() : new NativeAudio(src);
      aud.crossOrigin = "anonymous";
      trackedMedia.add(aud);
      syncMediaElementAudio(aud);
      return aud;
    };
    WrappedAudio.prototype = NativeAudio.prototype;
    window.Audio = WrappedAudio;
  }

  var NativeAC = window.AudioContext || window.webkitAudioContext;
  if (typeof NativeAC === "function") {
    var BaseProto = (typeof BaseAudioContext !== "undefined" && BaseAudioContext.prototype) || NativeAC.prototype;
    var realDestDesc = Object.getOwnPropertyDescriptor(BaseProto, "destination") ||
      Object.getOwnPropertyDescriptor(NativeAC.prototype, "destination");
    if (realDestDesc && typeof realDestDesc.get === "function") {
      class CrabAudioContext extends NativeAC {
        constructor(contextOptions) {
          super(contextOptions);
          audioContexts.add(this);
          this.addEventListener("statechange", () => { if (this.state === "closed") audioContexts.delete(this); else holdMotion(); });
          try {
            var realDest = realDestDesc.get.call(this);
            var master = this.createGain();
            master.gain.value = computeEffectiveGain();
            master.connect(realDest);
            masterGains.add(master);
            Object.defineProperty(this, "destination", {
              configurable: true,
              enumerable: true,
              get: function() { return master; }
            });
          } catch (_e) {}
        }
      }
      window.AudioContext = CrabAudioContext;
      if ("webkitAudioContext" in window) {
        window.webkitAudioContext = CrabAudioContext;
      }
    }
  }

  document.addEventListener("play", function(ev) {
    if (ev && ev.target && (ev.target.tagName === "AUDIO" || ev.target.tagName === "VIDEO")) {
      trackedMedia.add(ev.target);
      holdMotion();
      syncMediaElementAudio(ev.target);
    }
  }, true);

  ["log", "info", "warn", "error", "debug"].forEach(function(level) {
    var orig = console[level] ? console[level].bind(console) : console.log.bind(console);
    console[level] = function() {
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        parts.push(formatArg(arguments[i]));
      }
      var line = parts.join(" ");
      pushLog(level, line);
      if (level === "error") {
        pushRuntimeError("console", line);
      }
      return orig.apply(console, arguments);
    };
  });

  window.addEventListener("error", function(ev) {
    if (ev && ev.target && ev.target !== window && ev.target.tagName) {
      var t = ev.target;
      var tag = String(t.tagName).toLowerCase();
      var url = t.src || t.href || "";
      var msg = "Resource load failed: <" + tag + "> " + String(url);
      pushLog("error", msg);
      pushRuntimeError("resource", msg);
      return;
    }
    var errMsg = (ev && ev.error && ev.error.stack)
      ? String(ev.error.stack)
      : ((ev && ev.message ? ev.message : "Uncaught script error") +
         (ev && ev.filename ? " (" + ev.filename + ":" + (ev.lineno || 0) + ")" : ""));
    pushLog("error", errMsg);
    pushRuntimeError("script", errMsg);
  }, true);

  window.addEventListener("unhandledrejection", function(ev) {
    var r = ev ? ev.reason : "Unhandled rejection";
    var msg = (r && r.stack) ? String(r.stack) : formatArg(r);
    pushLog("error", "UnhandledRejection: " + msg);
    pushRuntimeError("promise", msg);
  });

  document.addEventListener("securitypolicyviolation", function(ev) {
    var directive = String((ev && (ev.effectiveDirective || ev.violatedDirective)) || "connect-src");
    var blockedUri = String((ev && ev.blockedURI) || "");
    cspViolations.push({
      directive: directive,
      blocked_uri: blockedUri,
      timestamp: nowIso()
    });
    pushLog("warn", "[CSP Blocked] " + directive + " -> " + blockedUri);
  });

  // Headless 隐藏视口下 Chromium 会对不透明源子帧节流原生 requestAnimationFrame，双路兜底定时器与主动 flush 可确保后台三维渲染循环不冻结
  var nativeRaf = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null;
  var nativeCaf = window.cancelAnimationFrame ? window.cancelAnimationFrame.bind(window) : null;
  var nextRafId = 1;
  var rafQueue = new Map();
  var fpsFrameCount = 0;
  var fpsWindowStart = performance.now();
  var currentFps = 60;

  function recordFrameTick(nowTs) {
    fpsFrameCount += 1;
    var elapsed = nowTs - fpsWindowStart;
    if (elapsed >= 320) {
      currentFps = Math.max(1, Math.min(240, Math.round((fpsFrameCount * 1000) / elapsed)));
      fpsFrameCount = 0;
      fpsWindowStart = nowTs;
    }
  }

  function disarmFrame(entry) {
    if (nativeCaf && entry.nativeId) nativeCaf(entry.nativeId);
    if (entry.timerId) clearTimeout(entry.timerId);
    entry.nativeId = entry.timerId = 0;
  }

  function armFrame(id, entry) {
    if (stoppedAt !== null) return;
    if (nativeRaf) entry.nativeId = nativeRaf(() => runSingleRaf(id, clockNow()));
    // 软件渲染时原生帧可能晚于 22ms。过早补帧会让 WebGL 指令排队，截图读回长时间阻塞。
    entry.timerId = setTimeout(() => runSingleRaf(id, clockNow()), nativeRaf ? 125 : 16);
  }

  function runSingleRaf(id, ts) {
    if (stoppedAt !== null) return;
    var entry = rafQueue.get(id);
    if (!entry) return;
    rafQueue.delete(id);
    disarmFrame(entry);
    recordFrameTick(ts);
    try {
      entry.cb(ts);
    } catch (err) {
      var msg = (err && err.stack) ? String(err.stack) : formatArg(err);
      pushLog("error", msg);
      pushRuntimeError("script", msg);
    }
  }

  window.requestAnimationFrame = function(callback) {
    if (typeof callback !== "function") return 0;
    var id = nextRafId++;
    var entry = { cb: callback, nativeId: 0, timerId: 0 };
    rafQueue.set(id, entry);
    armFrame(id, entry);
    return id;
  };

  window.cancelAnimationFrame = function(id) {
    var entry = rafQueue.get(id);
    if (!entry) return;
    rafQueue.delete(id);
    disarmFrame(entry);
  };

  function flushOneAnimationFrame() {
    if (stoppedAt !== null || rafQueue.size === 0) return;
    var ids = Array.from(rafQueue.keys());
    var ts = performance.now();
    for (var i = 0; i < ids.length; i++) {
      runSingleRaf(ids[i], ts);
    }
  }

  function sleepMs(ms) {
    return new Promise(function(resolve) {
      setTimeout(resolve, ms);
    });
  }

  async function advanceFramesOverMs(totalMs) {
    var remaining = Math.max(0, Math.min(10000, Number(totalMs) || 0));
    if (remaining <= 0) {
      flushOneAnimationFrame();
      return;
    }
    var end = nativeNow() + remaining;
    while (remaining > 0 && !isFrozen) {
      await sleepMs(Math.min(16, remaining));
      flushOneAnimationFrame();
      remaining = end - nativeNow();
    }
  }

  function releaseHeldKeysForFreeze() {
    if (heldKeys.size === 0) return;
    var entries = Array.from(heldKeys.values());
    heldKeys.clear();
    var target = (document.activeElement && document.activeElement !== document.documentElement)
      ? document.activeElement
      : (document.body || window);
    for (var i = 0; i < entries.length; i++) {
      var info = entries[i];
      try {
        target.dispatchEvent(new KeyboardEvent("keyup", {
          key: info.key,
          code: info.code,
          bubbles: true,
          cancelable: true
        }));
      } catch (_e) {}
    }
  }

  [
    "keydown",
    "keyup",
    "keypress",
    "pointerdown",
    "pointermove",
    "pointerup",
    "mousedown",
    "mousemove",
    "mouseup",
    "click",
    "dblclick",
    "wheel",
    "contextmenu"
  ].forEach(function(evtType) {
    window.addEventListener(evtType, function(ev) {
      if (isFrozen && ev.isTrusted) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }
    }, true);
  });

  function readCanvasSummary() {
    var list = document.querySelectorAll ? document.querySelectorAll("canvas") : [];
    var primary = null;
    var primaryArea = -1;
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      var r = c.getBoundingClientRect();
      var st = window.getComputedStyle(c);
      if (st.display === "none" || st.visibility === "hidden") continue;
      var area = Math.max(1, r.width) * Math.max(1, r.height);
      if (area > primaryArea) {
        primaryArea = area;
        primary = c;
      }
    }
    if (!primary && list.length > 0) primary = list[0];
    return {
      count: list.length,
      width: primary ? (primary.width || Math.round(primary.getBoundingClientRect().width)) : 0,
      height: primary ? (primary.height || Math.round(primary.getBoundingClientRect().height)) : 0,
      context_type: primary ? (canvasCtxMap.get(primary) || null) : null
    };
  }

  function readViewport() {
    return {
      width: Math.max(1, Math.round(window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 1280)),
      height: Math.max(1, Math.round(window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 730))
    };
  }

  var heartbeatTimer = 0;
  function emitHeartbeatNow() {
    heartbeatTimer = 0;
    var vp = readViewport();
    var cv = readCanvasSummary();
    postToParent("heartbeat", {
      ready: isReady,
      title: String(document.title || ""),
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      canvasCount: cv.count,
      canvasWidth: cv.width,
      canvasHeight: cv.height,
      contextType: cv.context_type,
      fps: currentFps,
      errorCount: errors.length
    });
  }

  function scheduleHeartbeat() {
    if (heartbeatTimer) return;
    heartbeatTimer = setTimeout(emitHeartbeatNow, 60);
  }

  setInterval(emitHeartbeatNow, 750);

  function normalizeKeyInput(rawKey, rawCode) {
    var k = String(rawKey || "");
    var c = rawCode ? String(rawCode) : "";
    if (/^Key[A-Z]$/.test(k)) {
      if (!c) c = k;
      k = k.slice(3).toLowerCase();
    } else if (/^Digit[0-9]$/.test(k)) {
      if (!c) c = k;
      k = k.slice(5);
    } else if (k === "Space" || k === " ") {
      k = " ";
      if (!c) c = "Space";
    } else if (k.length === 1 && /^[a-zA-Z]$/.test(k)) {
      if (!c) c = "Key" + k.toUpperCase();
    } else if (k.length === 1 && /^[0-9]$/.test(k)) {
      if (!c) c = "Digit" + k;
    } else if (!c) {
      c = k;
    }
    return { key: k, code: c };
  }

  function dispatchKeyEvt(evtType, act) {
    var norm = normalizeKeyInput(act.key, act.code);
    if (!norm.key && !norm.code) {
      throw new Error("Keyboard action requires non-empty 'key' or 'code'");
    }
    if (evtType === "keydown") {
      heldKeys.set(norm.code || norm.key, norm);
    } else if (evtType === "keyup") {
      heldKeys.delete(norm.code || norm.key);
    }
    var target = (document.activeElement && document.activeElement !== document.documentElement)
      ? document.activeElement
      : (document.body || document.documentElement);
    var init = {
      key: norm.key,
      code: norm.code,
      bubbles: true,
      cancelable: true,
      shiftKey: Boolean(act.shift),
      ctrlKey: Boolean(act.ctrl),
      altKey: Boolean(act.alt),
      metaKey: Boolean(act.meta)
    };
    target.dispatchEvent(new KeyboardEvent(evtType, init));
  }

  function resolveActionTargetAndCoords(act, fallbackX, fallbackY) {
    var vp = readViewport();
    if (act.selector) {
      var found = document.querySelector(act.selector);
      if (!found) {
        throw new Error("Selector not found in page: " + act.selector);
      }
      var r = found.getBoundingClientRect();
      var cx = typeof act.x === "number" ? act.x : (r.left + r.width / 2);
      var cy = typeof act.y === "number" ? act.y : (r.top + r.height / 2);
      return { el: found, x: cx, y: cy };
    }
    var px = typeof act.x === "number" ? act.x : (typeof fallbackX === "number" ? fallbackX : vp.width / 2);
    var py = typeof act.y === "number" ? act.y : (typeof fallbackY === "number" ? fallbackY : vp.height / 2);
    var hit = document.elementFromPoint(px, py) || document.querySelector("canvas") || document.body || document.documentElement;
    return { el: hit, x: px, y: py };
  }

  function firePointerAndMouse(target, pType, mType, opts) {
    var common = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: opts.x,
      clientY: opts.y,
      screenX: opts.x,
      screenY: opts.y,
      button: opts.button,
      buttons: opts.buttons,
      movementX: opts.movementX || 0,
      movementY: opts.movementY || 0,
      shiftKey: Boolean(opts.shift),
      ctrlKey: Boolean(opts.ctrl),
      altKey: Boolean(opts.alt),
      metaKey: Boolean(opts.meta)
    };
    if (pType && typeof PointerEvent === "function") {
      target.dispatchEvent(new PointerEvent(pType, Object.assign({}, common, {
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
        pressure: opts.buttons > 0 ? 0.5 : 0
      })));
    }
    if (mType) {
      target.dispatchEvent(new MouseEvent(mType, common));
    }
  }

  async function executeInteractActions(actions) {
    if (!Array.isArray(actions)) {
      throw new Error("interact_page requires an 'actions' array");
    }
    var count = 0;
    for (var i = 0; i < actions.length; i++) {
      var act = actions[i] || {};
      var kind = String(act.type || "");
      if (kind === "key") {
        dispatchKeyEvt("keydown", act);
        var hold = typeof act.hold_ms === "number" && act.hold_ms > 0 ? act.hold_ms : 48;
        await advanceFramesOverMs(hold);
        dispatchKeyEvt("keyup", act);
        await advanceFramesOverMs(16);
      } else if (kind === "keydown") {
        dispatchKeyEvt("keydown", act);
        await advanceFramesOverMs(16);
      } else if (kind === "keyup") {
        dispatchKeyEvt("keyup", act);
        await advanceFramesOverMs(16);
      } else if (kind === "click" || kind === "click_selector") {
        if (kind === "click_selector" && !act.selector) {
          throw new Error("click_selector requires a non-empty 'selector'");
        }
        var btn = typeof act.button === "number" ? act.button : 0;
        var mask = 1 << btn;
        var hitInfo = resolveActionTargetAndCoords(act);
        firePointerAndMouse(hitInfo.el, "pointermove", "mousemove", {
          x: hitInfo.x, y: hitInfo.y, button: -1, buttons: 0
        });
        firePointerAndMouse(hitInfo.el, "pointerdown", "mousedown", {
          x: hitInfo.x, y: hitInfo.y, button: btn, buttons: mask,
          shift: act.shift, ctrl: act.ctrl, alt: act.alt, meta: act.meta
        });
        firePointerAndMouse(hitInfo.el, "pointerup", "mouseup", {
          x: hitInfo.x, y: hitInfo.y, button: btn, buttons: 0,
          shift: act.shift, ctrl: act.ctrl, alt: act.alt, meta: act.meta
        });
        firePointerAndMouse(hitInfo.el, null, "click", {
          x: hitInfo.x, y: hitInfo.y, button: btn, buttons: 0,
          shift: act.shift, ctrl: act.ctrl, alt: act.alt, meta: act.meta
        });
        await advanceFramesOverMs(24);
      } else if (kind === "drag") {
        var vp = readViewport();
        var fx = typeof act.from_x === "number" ? act.from_x : vp.width * 0.5;
        var fy = typeof act.from_y === "number" ? act.from_y : vp.height * 0.5;
        var tx = typeof act.to_x === "number" ? act.to_x : fx + 120;
        var ty = typeof act.to_y === "number" ? act.to_y : fy;
        var dragBtn = typeof act.button === "number" ? act.button : 0;
        var dragMask = 1 << dragBtn;
        var steps = Math.max(2, Math.min(120, Math.round(typeof act.steps === "number" ? act.steps : 10)));
        var totalDur = Math.max(16, Math.min(4000, typeof act.duration_ms === "number" ? act.duration_ms : 120));
        var stepWait = Math.max(4, Math.round(totalDur / steps));

        var startEl = act.selector
          ? document.querySelector(act.selector)
          : (document.elementFromPoint(fx, fy) || document.querySelector("canvas") || document.body || document.documentElement);
        if (!startEl) {
          throw new Error("Drag target element not found");
        }

        firePointerAndMouse(startEl, "pointermove", "mousemove", {
          x: fx, y: fy, button: -1, buttons: 0
        });
        firePointerAndMouse(startEl, "pointerdown", "mousedown", {
          x: fx, y: fy, button: dragBtn, buttons: dragMask,
          shift: act.shift, ctrl: act.ctrl, alt: act.alt, meta: act.meta
        });

        var prevX = fx;
        var prevY = fy;
        for (var s = 1; s <= steps; s++) {
          var ratio = s / steps;
          var curX = fx + (tx - fx) * ratio;
          var curY = fy + (ty - fy) * ratio;
          firePointerAndMouse(startEl, "pointermove", "mousemove", {
            x: curX,
            y: curY,
            movementX: curX - prevX,
            movementY: curY - prevY,
            button: -1,
            buttons: dragMask,
            shift: act.shift, ctrl: act.ctrl, alt: act.alt, meta: act.meta
          });
          prevX = curX;
          prevY = curY;
          await sleepMs(stepWait);
          flushOneAnimationFrame();
        }

        firePointerAndMouse(startEl, "pointerup", "mouseup", {
          x: tx, y: ty, button: dragBtn, buttons: 0,
          shift: act.shift, ctrl: act.ctrl, alt: act.alt, meta: act.meta
        });
        await advanceFramesOverMs(32);
      } else if (kind === "wheel") {
        var whHit = resolveActionTargetAndCoords(act);
        whHit.el.dispatchEvent(new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: whHit.x,
          clientY: whHit.y,
          deltaX: typeof act.delta_x === "number" ? act.delta_x : 0,
          deltaY: typeof act.delta_y === "number" ? act.delta_y : 120,
          deltaMode: 0
        }));
        await advanceFramesOverMs(24);
      } else if (kind === "wait_ms" || kind === "wait") {
        var waitDur = typeof act.ms === "number" ? act.ms : (typeof act.duration_ms === "number" ? act.duration_ms : 60);
        await advanceFramesOverMs(waitDur);
      } else {
        throw new Error("Unsupported interact_page action type: " + kind);
      }
      count += 1;
    }
    emitHeartbeatNow();
    return {
      executed: count,
      viewport: readViewport(),
      error_count: errors.length
    };
  }

  function isNonTransparentColor(cssColor) {
    if (!cssColor || cssColor === "transparent" || cssColor === "rgba(0, 0, 0, 0)") {
      return false;
    }
    return true;
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    var radius = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  async function composeScreenshotData() {
    await sleepMs(16);
    flushOneAnimationFrame();

    var vp = readViewport();
    var out = origCreateElement
      ? origCreateElement.call(document, "canvas")
      : document.createElement("canvas");
    out.width = vp.width;
    out.height = vp.height;
    var ctx = out.getContext("2d");
    if (!ctx) {
      throw new Error("Failed to create 2D offscreen compositing context");
    }

    var rootBg = document.documentElement ? window.getComputedStyle(document.documentElement).backgroundColor : "";
    var bodyBg = document.body ? window.getComputedStyle(document.body).backgroundColor : "";
    ctx.fillStyle = isNonTransparentColor(bodyBg)
      ? bodyBg
      : (isNonTransparentColor(rootBg) ? rootBg : "#0F172A");
    ctx.fillRect(0, 0, vp.width, vp.height);

    var canvases = document.querySelectorAll ? document.querySelectorAll("canvas") : [];
    for (var i = 0; i < canvases.length; i++) {
      var c = canvases[i];
      if (c === out) continue;
      var st = window.getComputedStyle(c);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) continue;
      var rect = c.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      try {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, Number(st.opacity) || 1));
        ctx.drawImage(c, rect.left, rect.top, rect.width, rect.height);
        ctx.restore();
      } catch (_e) {}
    }

    var skipTags = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1 };
    function walkDomHud(node) {
      if (!node || node.nodeType !== 1) return;
      var el = node;
      var tag = String(el.tagName || "").toUpperCase();
      if (skipTags[tag] || tag === "CANVAS") return;
      var st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) return;

      var rect = el.getBoundingClientRect();
      if (tag !== "HTML" && tag !== "BODY" && rect.width > 0.5 && rect.height > 0.5) {
        var hasBg = isNonTransparentColor(st.backgroundColor);
        var bw = parseFloat(st.borderTopWidth || "0") || 0;
        var hasBorder = bw > 0 && st.borderTopStyle !== "none" && isNonTransparentColor(st.borderTopColor);
        var br = parseFloat(st.borderTopLeftRadius || "0") || 0;
        if (hasBg || hasBorder) {
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, Number(st.opacity) || 1));
          drawRoundedRectPath(ctx, rect.left, rect.top, rect.width, rect.height, br);
          if (hasBg) {
            ctx.fillStyle = st.backgroundColor;
            ctx.fill();
          }
          if (hasBorder) {
            ctx.lineWidth = bw;
            ctx.strokeStyle = st.borderTopColor;
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      var children = el.childNodes;
      for (var cIdx = 0; cIdx < children.length; cIdx++) {
        var ch = children[cIdx];
        if (ch.nodeType === 3) {
          var rawTxt = String(ch.nodeValue || "").replace(/\\s+/g, " ").trim();
          if (!rawTxt) continue;
          try {
            var rng = document.createRange();
            rng.selectNodeContents(ch);
            var clientRects = rng.getClientRects();
            if (clientRects && clientRects.length > 0) {
              ctx.save();
              ctx.globalAlpha = Math.max(0, Math.min(1, Number(st.opacity) || 1));
              ctx.font = (st.fontStyle || "normal") + " " + (st.fontWeight || "400") + " " + (st.fontSize || "12px") + " " + (st.fontFamily || "sans-serif");
              ctx.fillStyle = st.color || "#F8FAFC";
              ctx.textBaseline = "top";
              var r0 = clientRects[0];
              ctx.fillText(rawTxt, r0.left, r0.top + 1);
              ctx.restore();
            }
          } catch (_e) {}
        } else if (ch.nodeType === 1) {
          walkDomHud(ch);
        }
      }
    }

    if (document.body) {
      walkDomHud(document.body);
    }

    var dataUrl = out.toDataURL("image/png");
    var prefix = "data:image/png;base64,";
    var base64 = dataUrl.indexOf(prefix) === 0 ? dataUrl.slice(prefix.length) : dataUrl;
    return {
      base64: base64,
      width: vp.width,
      height: vp.height,
      error_count: errors.length
    };
  }

  window.addEventListener("message", function(ev) {
    var d = ev && ev.data;
    if (ev.source !== window.parent || ev.origin !== CFG.parentOrigin || !d || d.__crabui_web_cmd__ !== true || d.nonce !== CFG.nonce) return;
    var reqId = d.reqId;
    var cmd = d.cmd;

    if (cmd === "set-audio") {
      audioMuted = Boolean(d.muted);
      if (typeof d.volume === "number" && Number.isFinite(d.volume)) {
        audioVolume = Math.max(0, Math.min(100, d.volume));
      }
      applyAudioStateAll();
      if (reqId) postToParent("cmd-ok", { ok: true }, reqId);
      return;
    }

    if (cmd === "watch-dom") { watchDom(Boolean(d.enabled)); return; }
    if (cmd === "dom-tree" || cmd === "dom-pick") {
      try {
        postToParent("cmd-ok",cmd === "dom-tree" ? listDom(d.open) : describeDom(d),reqId);
      } catch (err) {
        postToParent("cmd-err",{message:String(err)},reqId);
      }
      return;
    }
    if (cmd === "set-frozen") {
      isFrozen = Boolean(d.frozen);
      if (isFrozen) {
        releaseHeldKeysForFreeze();
      }
      pausePreview(isFrozen);
      if (reqId) postToParent("cmd-ok", { ok: true }, reqId);
      return;
    }

    if (cmd === "inspect") {
      flushOneAnimationFrame();
      var vp = readViewport();
      var cv = readCanvasSummary();
      var snap = {
        ready: isReady,
        title: String(document.title || ""),
        viewport: vp,
        canvas: cv,
        fps: currentFps,
        logs: logs.slice(),
        error_count: errors.length,
        errors: errors.slice(),
        csp_violations: cspViolations.slice()
      };
      if (d.clear_logs) {
        logs.length = 0;
        errors.length = 0;
        cspViolations.length = 0;
        scheduleHeartbeat();
      }
      postToParent("cmd-ok", snap, reqId);
      return;
    }

    if (cmd === "interact") {
      if (isFrozen) { postToParent("cmd-err", { message: "Preview is paused" }, reqId); return; }
      executeInteractActions(d.actions)
        .then(function(res) {
          postToParent("cmd-ok", res, reqId);
        })
        .catch(function(err) {
          postToParent("cmd-err", {
            message: err && err.message ? err.message : String(err),
            stack: err && err.stack ? err.stack : undefined
          }, reqId);
        });
      return;
    }

    if (cmd === "screenshot") {
      composeScreenshotData()
        .then(function(res) {
          postToParent("cmd-ok", res, reqId);
        })
        .catch(function(err) {
          postToParent("cmd-err", {
            message: err && err.message ? err.message : String(err),
            stack: err && err.stack ? err.stack : undefined
          }, reqId);
        });
      return;
    }
  });

  var inFlightFetches = 0;
  if (typeof window.fetch === "function") {
    var origFetch = window.fetch.bind(window);
    window.fetch = function() {
      inFlightFetches += 1;
      var p;
      try {
        p = origFetch.apply(window, arguments);
      } catch (err) {
        inFlightFetches = Math.max(0, inFlightFetches - 1);
        throw err;
      }
      return Promise.resolve(p).finally(function() {
        inFlightFetches = Math.max(0, inFlightFetches - 1);
      });
    };
  }

  function markBridgeReady() {
    if (isReady) return;
    var deadline = performance.now() + 1500;
    function pollSettled() {
      if (isReady) return;
      if (inFlightFetches > 0 && performance.now() < deadline) {
        setTimeout(pollSettled, 20);
        return;
      }
      applyAudioStateAll();
      flushOneAnimationFrame();
      setTimeout(function() {
        if (inFlightFetches > 0 && performance.now() < deadline) {
          setTimeout(pollSettled, 20);
          return;
        }
        flushOneAnimationFrame();
        isReady = true;
        pausePreview(isFrozen);
        var vp = readViewport();
        var cv = readCanvasSummary();
        postToParent("ready", {
          ready: true,
          title: String(document.title || ""),
          viewport: vp,
          canvas: cv,
          fps: currentFps,
          error_count: errors.length
        });
        emitHeartbeatNow();
      }, 32);
    }
    pollSettled();
  }

  if (document.readyState === "complete") {
    markBridgeReady();
  } else {
    window.addEventListener("load", markBridgeReady, { once: true });
  }
})();`;
}

export function buildSandboxedSrcDoc(params: {
  rawHtml: string;
  baseHref: string;
  nonce: string;
  parentOrigin: string;
  initialMuted: boolean;
  initialVolume: number;
  initialFrozen: boolean;
}): string {
  const safeBase = escapeHtmlAttr(params.baseHref);
  const scriptCode = buildPreloadBridgeScript({
    nonce: params.nonce,
    parentOrigin: params.parentOrigin,
    initialMuted: params.initialMuted,
    initialVolume: params.initialVolume,
    initialFrozen: params.initialFrozen,
  });
  const injection = `<base href="${safeBase}" /><script>${scriptCode}</script>`;
  const html = params.rawHtml;

  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>${injection}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html([^>]*)>/i, `<html$1><head>${injection}</head>`);
  }
  if (/<!doctype[^>]*>/i.test(html)) {
    return html.replace(
      /<!doctype([^>]*)>/i,
      `<!doctype$1><head>${injection}</head>`
    );
  }
  return `<head>${injection}</head>${html}`;
}

export function isSupportedHtmlPath(relPath: string): boolean {
  const lower = relPath.trim().toLowerCase();
  return lower.endsWith(".html") || lower.endsWith(".htm");
}

export function extractParentDirectory(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  if (idx <= 0) return "workspaces/desktop";
  return relPath.slice(0, idx);
}
