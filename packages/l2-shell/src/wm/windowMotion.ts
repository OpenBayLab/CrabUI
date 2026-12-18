import {
  EASE_EXIT_CSS,
  EASE_FLUID_CSS,
  TASKBAR_HEIGHT,
  getStagePortalRoot,
  getStageViewport,
  getUiScaleFactor,
} from "@crabui/ui";
import { computeSnapBounds, type WindowBounds } from "../state/windowHelpers";

export type WindowEntranceMotion =
  | { kind: "open" }
  | { kind: "restore" }
  | { kind: "detach"; fromRect: WindowBounds };
export type WindowExitKind = "close" | "minimize" | "attach";

let desktopMotionReady = false;
let ghostCounter = 1;
let pendingRightPaneEnter = false;
let pendingRightPaneCollapseWidth = 0;

const pendingWindowEntrances = new Map<string, WindowEntranceMotion>();

export function markDesktopMotionReady(): void {
  desktopMotionReady = true;
}

export function recordWindowEntrance(
  winId: string,
  motion: WindowEntranceMotion
): void {
  if (!desktopMotionReady) return;
  pendingWindowEntrances.set(winId, motion);
}

export function consumeWindowEntrance(
  winId: string
): WindowEntranceMotion | null {
  const hit = pendingWindowEntrances.get(winId) ?? null;
  if (hit) {
    pendingWindowEntrances.delete(winId);
  }
  return hit;
}

export function recordAgentRightPaneEntrance(): void {
  if (!desktopMotionReady) return;
  pendingRightPaneEnter = true;
}

export function consumeAgentRightPaneEntrance(): boolean {
  const v = pendingRightPaneEnter;
  pendingRightPaneEnter = false;
  return v;
}

export function recordRightPaneCollapseWidth(): void {
  if (!desktopMotionReady || typeof document === "undefined") return;
  const stage = getStagePortalRoot();
  const pane = document.querySelector<HTMLElement>(
    '[data-agent-right-pane="true"]'
  );
  if (!stage || !pane) return;
  const scale = getUiScaleFactor();
  const w = pane.getBoundingClientRect().width / scale;
  if (w > 20) {
    pendingRightPaneCollapseWidth = Math.round(w);
  }
}

export function consumeRightPaneCollapseWidth(): number {
  const w = pendingRightPaneCollapseWidth;
  pendingRightPaneCollapseWidth = 0;
  return w;
}

function measureElementStageRect(el: Element | null): WindowBounds | null {
  if (!el || typeof document === "undefined") return null;
  const stage = getStagePortalRoot();
  if (!stage) return null;
  const scale = getUiScaleFactor();
  const sr = stage.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  return {
    x: (r.left - sr.left) / scale,
    y: (r.top - sr.top) / scale,
    width: r.width / scale,
    height: r.height / scale,
  };
}

export function captureAgentRightPaneStageRect(): WindowBounds | null {
  if (typeof document === "undefined") return null;
  const pane = document.querySelector<HTMLElement>(
    '[data-agent-right-pane="true"]'
  );
  const surface = (pane?.firstElementChild as HTMLElement | null) ?? pane;
  return measureElementStageRect(surface);
}

function computeMaximizedAgentRightPaneDestRect(): WindowBounds {
  const maxBounds = computeSnapBounds("max");
  const hasSidebar =
    typeof document !== "undefined"
      ? Boolean(document.querySelector('[data-agent-chat-sidebar="true"]'))
      : true;
  const sidebarW = hasSidebar ? 232 : 0;
  const remW = Math.max(420, maxBounds.width - sidebarW);
  const rightOuterW = remW * 0.54;
  return {
    x: Math.round(maxBounds.x + sidebarW + remW * 0.46),
    y: maxBounds.y + 10,
    width: Math.max(200, Math.round(rightOuterW - 10)),
    height: Math.max(200, maxBounds.height - 20),
  };
}

export function resolveTaskbarTabStageCenter(winId: string): {
  cx: number;
  cy: number;
} {
  if (typeof document !== "undefined") {
    const tabRect = measureElementStageRect(
      document.querySelector(`[data-taskbar-tab="${winId}"]`)
    );
    if (tabRect) {
      return {
        cx: tabRect.x + tabRect.width * 0.5,
        cy: tabRect.y + tabRect.height * 0.5,
      };
    }
  }
  const { vh } = getStageViewport();
  return {
    cx: 148,
    cy: vh - TASKBAR_HEIGHT * 0.5,
  };
}

function buildSanitizedClone(sourceEl: HTMLElement): HTMLElement {
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  const suffix = `_wm_g${ghostCounter++}`;

  const srcInputs = sourceEl.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement
  >("input, textarea");
  const dstInputs = clone.querySelectorAll<
    HTMLInputElement | HTMLTextAreaElement
  >("input, textarea");
  srcInputs.forEach((src, i) => {
    const dst = dstInputs[i];
    if (dst) dst.value = src.value;
  });

  const idMap = new Map<string, string>();
  const allNodes = [clone, ...Array.from(clone.querySelectorAll("*"))];

  for (const node of allNodes) {
    const existingId = node.getAttribute("id");
    if (existingId) {
      const nextId = `${existingId}${suffix}`;
      idMap.set(existingId, nextId);
      node.setAttribute("id", nextId);
    }
    const attrs = Array.from(node.attributes);
    for (const attr of attrs) {
      if (
        attr.name.startsWith("data-") ||
        attr.name === "role" ||
        attr.name.startsWith("aria-")
      ) {
        node.removeAttribute(attr.name);
      }
    }
  }

  if (idMap.size > 0) {
    for (const node of allNodes) {
      for (const attr of Array.from(node.attributes)) {
        if (attr.value.includes("url(#")) {
          const replaced = attr.value.replace(
            /url\(#([^)]+)\)/g,
            (full, refId: string) => {
              const mapped = idMap.get(refId);
              return mapped ? `url(#${mapped})` : full;
            }
          );
          if (replaced !== attr.value) {
            node.setAttribute(attr.name, replaced);
          }
        }
      }
    }
  }

  return clone;
}

function mountTimedGhost(
  stage: HTMLElement,
  rect: WindowBounds,
  zIndex: number,
  origin: string,
  clone: HTMLElement,
  keyframes: Keyframe[],
  duration: number,
  easing: string
): void {
  const ghostWrap = document.createElement("div");
  ghostWrap.setAttribute("aria-hidden", "true");
  Object.assign(ghostWrap.style, {
    position: "fixed",
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    zIndex: String(zIndex),
    pointerEvents: "none",
    transformOrigin: origin,
    willChange: "transform, opacity",
  });
  ghostWrap.appendChild(clone);
  stage.appendChild(ghostWrap);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    ghostWrap.remove();
  };

  if (typeof ghostWrap.animate === "function") {
    const anim = ghostWrap.animate(keyframes, {
      duration,
      easing,
      fill: "forwards",
    });
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
    window.setTimeout(cleanup, duration + 80);
  } else {
    cleanup();
  }
}

export function spawnWindowExitGhost(
  winId: string,
  kind: WindowExitKind
): void {
  if (!desktopMotionReady || typeof document === "undefined") return;
  const stage = getStagePortalRoot();
  const winEl = document.querySelector<HTMLElement>(
    `[data-window-root="${winId}"]`
  );
  if (!stage || !winEl) return;

  const fromRect = measureElementStageRect(winEl);
  if (!fromRect) return;

  const surfaceSource =
    (winEl.firstElementChild as HTMLElement | null) ?? winEl;
  const clone = buildSanitizedClone(surfaceSource);
  const rawZ = Number.parseInt(window.getComputedStyle(winEl).zIndex || "40", 10);
  const baseZ = Number.isFinite(rawZ) ? rawZ : 40;

  if (kind === "close") {
    mountTimedGhost(
      stage,
      fromRect,
      baseZ,
      "50% 50%",
      clone,
      [
        { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        { opacity: 0, transform: "translate3d(0, 8px, 0) scale(0.95)" },
      ],
      185,
      EASE_EXIT_CSS
    );
    return;
  }

  if (kind === "minimize") {
    const tabCenter = resolveTaskbarTabStageCenter(winId);
    const dx = tabCenter.cx - (fromRect.x + fromRect.width * 0.5);
    const dy = tabCenter.cy - (fromRect.y + fromRect.height * 0.5);
    mountTimedGhost(
      stage,
      fromRect,
      baseZ,
      "50% 50%",
      clone,
      [
        { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
        {
          opacity: 0.72,
          transform: `translate3d(${dx * 0.62}px, ${dy * 0.62}px, 0) scale(0.46, 0.42)`,
          offset: 0.55,
        },
        {
          opacity: 0,
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.14, 0.1)`,
        },
      ],
      240,
      "cubic-bezier(0.32, 0.02, 0.22, 1)"
    );
    return;
  }

  const destRect = computeMaximizedAgentRightPaneDestRect();
  const dx = destRect.x - fromRect.x;
  const dy = destRect.y - fromRect.y;
  const sx = destRect.width / Math.max(1, fromRect.width);
  const sy = destRect.height / Math.max(1, fromRect.height);

  mountTimedGhost(
    stage,
    fromRect,
    Math.max(baseZ, 480),
    "0 0",
    clone,
    [
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1, 1)" },
      {
        opacity: 0.62,
        transform: `translate3d(${dx * 0.78}px, ${dy * 0.78}px, 0) scale(${1 + (sx - 1) * 0.78}, ${1 + (sy - 1) * 0.78})`,
        offset: 0.54,
      },
      {
        opacity: 0,
        transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
      },
    ],
    250,
    EASE_FLUID_CSS
  );
}

export function spawnAgentRightPaneCloseGhost(): void {
  if (!desktopMotionReady || typeof document === "undefined") return;
  const stage = getStagePortalRoot();
  const pane = document.querySelector<HTMLElement>(
    '[data-agent-right-pane="true"]'
  );
  const surface = (pane?.firstElementChild as HTMLElement | null) ?? null;
  if (!stage || !surface) return;
  const rect = measureElementStageRect(surface);
  if (!rect) return;
  const clone = buildSanitizedClone(surface);
  mountTimedGhost(
    stage,
    rect,
    460,
    "50% 50%",
    clone,
    [
      { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
      { opacity: 0, transform: "translate3d(12px, 0, 0) scale(0.975)" },
    ],
    185,
    EASE_EXIT_CSS
  );
}
