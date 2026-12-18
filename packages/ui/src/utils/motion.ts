import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export const EASE_FLUID_CSS = "cubic-bezier(0.22, 1, 0.36, 1)";
export const EASE_EXIT_CSS = "cubic-bezier(0.32, 0, 0.24, 1)";

export function easeFluidOut(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3.6);
}

export function interpLiquidInterval(
  fromStart: number,
  fromEnd: number,
  toStart: number,
  toEnd: number,
  t: number,
  maxExtraStretch: number
): { start: number; end: number } {
  const u = Math.max(0, Math.min(1, t));
  if (u >= 1) return { start: toStart, end: toEnd };
  if (u <= 0) return { start: fromStart, end: fromEnd };

  const fLead = 1 - Math.pow(1 - u, 4.2);
  const fTrail = 1 - Math.pow(1 - Math.pow(u, 1.55), 3.0);
  const maxAllowedSpan =
    Math.max(fromEnd - fromStart, toEnd - toStart) + maxExtraStretch;

  const deltaCenter = (toStart + toEnd) * 0.5 - (fromStart + fromEnd) * 0.5;
  if (deltaCenter >= 0) {
    const end = fromEnd + (toEnd - fromEnd) * fLead;
    const rawStart = fromStart + (toStart - fromStart) * fTrail;
    const start = Math.max(rawStart, end - maxAllowedSpan);
    return { start, end };
  }

  const start = fromStart + (toStart - fromStart) * fLead;
  const rawEnd = fromEnd + (toEnd - fromEnd) * fTrail;
  const end = Math.min(rawEnd, start + maxAllowedSpan);
  return { start, end };
}

interface LiquidPillState {
  pos: number;
  span: number;
  crossPos: number;
  crossSpan: number;
  ready: boolean;
}

export function useLiquidPill({
  activeKey,
  axis = "x",
  durationMs = 245,
  maxStretchPx = 26,
  immediate = false,
  fixedSpan,
}: {
  activeKey: string | null;
  axis?: "x" | "y";
  durationMs?: number;
  maxStretchPx?: number;
  immediate?: boolean;
  fixedSpan?: number;
}) {
  const nodesRef = useRef<Map<string, HTMLElement>>(new Map());
  const rafRef = useRef<number | null>(null);
  const prevKeyRef = useRef<string | null | undefined>(undefined);
  const liveRef = useRef<LiquidPillState>({
    pos: 0,
    span: 0,
    crossPos: 0,
    crossSpan: 0,
    ready: false,
  });
  const [pill, setPill] = useState<LiquidPillState>(liveRef.current);

  const commitState = useCallback((next: LiquidPillState) => {
    liveRef.current = next;
    setPill((prev) =>
      Math.abs(prev.pos - next.pos) < 0.15 &&
      Math.abs(prev.span - next.span) < 0.15 &&
      Math.abs(prev.crossPos - next.crossPos) < 0.15 &&
      Math.abs(prev.crossSpan - next.crossSpan) < 0.15 &&
      prev.ready === next.ready
        ? prev
        : next
    );
  }, []);

  const measureTarget = useCallback(
    (key: string | null) => {
      if (key === null) return null;
      const el = nodesRef.current.get(key);
      if (!el) return null;
      const rawStart = axis === "x" ? el.offsetLeft : el.offsetTop;
      const rawSpan = axis === "x" ? el.offsetWidth : el.offsetHeight;
      const crossPos = axis === "x" ? el.offsetTop : el.offsetLeft;
      const crossSpan = axis === "x" ? el.offsetHeight : el.offsetWidth;
      if (rawSpan <= 0) return null;
      if (fixedSpan && fixedSpan > 0) {
        const centeredPos = rawStart + (rawSpan - fixedSpan) * 0.5;
        return { pos: centeredPos, span: fixedSpan, crossPos, crossSpan };
      }
      return { pos: rawStart, span: rawSpan, crossPos, crossSpan };
    },
    [axis, fixedSpan]
  );

  const cancelAnim = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const syncImmediate = useCallback(() => {
    const m = measureTarget(activeKey);
    if (!m) {
      if (activeKey === null && liveRef.current.ready) {
        cancelAnim();
        commitState({ ...liveRef.current, ready: false });
      }
      return;
    }
    cancelAnim();
    commitState({ ...m, ready: true });
  }, [activeKey, cancelAnim, commitState, measureTarget]);

  useLayoutEffect(() => {
    const m = measureTarget(activeKey);
    const prevKey = prevKeyRef.current;
    prevKeyRef.current = activeKey;

    if (!m) {
      if (activeKey === null) {
        cancelAnim();
        commitState({ ...liveRef.current, ready: false });
      }
      return;
    }

    const cur = liveRef.current;
    const isInitialOrSameKey =
      prevKey === undefined || prevKey === null || prevKey === activeKey || !cur.ready;

    if (immediate || isInitialOrSameKey) {
      cancelAnim();
      commitState({ ...m, ready: true });
      return;
    }

    const fromStart = cur.pos;
    const fromEnd = cur.pos + cur.span;
    const fromCrossPos = cur.crossPos;
    const fromCrossSpan = cur.crossSpan;
    const toStart = m.pos;
    const toEnd = m.pos + m.span;

    if (
      Math.abs(toStart - fromStart) < 0.5 &&
      Math.abs(toEnd - fromEnd) < 0.5
    ) {
      cancelAnim();
      commitState({ ...m, ready: true });
      return;
    }

    cancelAnim();
    const t0 = performance.now();

    const step = (now: number) => {
      const elapsed = now - t0;
      const t = Math.min(1, elapsed / durationMs);
      const { start, end } = interpLiquidInterval(
        fromStart,
        fromEnd,
        toStart,
        toEnd,
        t,
        maxStretchPx
      );
      const ce = easeFluidOut(t);
      const nextState: LiquidPillState = {
        pos: start,
        span: Math.max(2, end - start),
        crossPos: fromCrossPos + (m.crossPos - fromCrossPos) * ce,
        crossSpan: fromCrossSpan + (m.crossSpan - fromCrossSpan) * ce,
        ready: true,
      };
      commitState(nextState);
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);
  }, [
    activeKey,
    cancelAnim,
    commitState,
    durationMs,
    immediate,
    maxStretchPx,
    measureTarget,
  ]);

  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const activeEl = activeKey !== null ? nodesRef.current.get(activeKey) : null;
    const parentEl = activeEl?.parentElement ?? null;
    if (!activeEl && !parentEl) return;

    const ro = new ResizeObserver(() => {
      if (rafRef.current === null) {
        syncImmediate();
      }
    });
    if (activeEl) ro.observe(activeEl);
    if (parentEl) ro.observe(parentEl);
    return () => ro.disconnect();
  }, [activeKey, syncImmediate]);

  useEffect(() => cancelAnim, [cancelAnim]);

  const registerItem = useCallback((key: string, node: HTMLElement | null) => {
    if (node) {
      nodesRef.current.set(key, node);
    } else {
      nodesRef.current.delete(key);
    }
  }, []);

  return {
    ...pill,
    registerItem,
  };
}
