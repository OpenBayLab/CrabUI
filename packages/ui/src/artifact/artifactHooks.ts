import { useCallback, useEffect, useRef, useState } from "react";
import type React from "react";

export function stopWheelIfScrollable(e: React.WheelEvent<HTMLElement>) {
  const el = e.currentTarget;
  const canScrollY = el.scrollHeight > el.clientHeight + 1;
  const canScrollX = el.scrollWidth > el.clientWidth + 1;
  if (canScrollY || canScrollX) {
    e.stopPropagation();
  }
}

export function useContinuousPageScroll(totalPages: number) {
  const [pageIdx, setPageIdx] = useState(0);
  const stageScrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLElement | null>>([]);
  const programmaticScrollUntilRef = useRef(0);

  const clampedPageIdx = Math.min(Math.max(0, pageIdx), Math.max(0, totalPages - 1));

  useEffect(() => {
    pageRefs.current.length = totalPages;
  }, [totalPages]);

  const scrollToPage = useCallback(
    (targetIdx: number, behavior: ScrollBehavior = "smooth") => {
      const clamped = Math.max(0, Math.min(totalPages - 1, targetIdx));
      setPageIdx(clamped);
      programmaticScrollUntilRef.current =
        Date.now() + (behavior === "smooth" ? 420 : 120);
      const pageEl = pageRefs.current[clamped];
      const container = stageScrollRef.current;
      if (pageEl && container) {
        const containerRect = container.getBoundingClientRect();
        const pageRect = pageEl.getBoundingClientRect();
        const nextTop =
          container.scrollTop + (pageRect.top - containerRect.top) - 16;
        container.scrollTo({
          top: Math.max(0, nextTop),
          behavior,
        });
      }
    },
    [totalPages]
  );

  const handleStageScroll = useCallback(() => {
    if (Date.now() < programmaticScrollUntilRef.current) return;
    const container = stageScrollRef.current;
    if (!container || totalPages <= 1) return;

    const containerRect = container.getBoundingClientRect();
    const anchorY = containerRect.top + containerRect.height * 0.36;

    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < totalPages; i += 1) {
      const el = pageRefs.current[i];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top <= anchorY && rect.bottom >= anchorY) {
        bestIdx = i;
        bestDist = 0;
        break;
      }
      const dist = Math.min(
        Math.abs(rect.top - anchorY),
        Math.abs(rect.bottom - anchorY)
      );
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setPageIdx((prev) => (prev === bestIdx ? prev : bestIdx));
  }, [totalPages]);

  return {
    pageIdx,
    clampedPageIdx,
    setPageIdx,
    stageScrollRef,
    pageRefs,
    programmaticScrollUntilRef,
    scrollToPage,
    handleStageScroll,
  };
}

export function useZoomControls({
  initial = 100,
  min = 50,
  max = 200,
  step = 15,
}: {
  initial?: number;
  min?: number;
  max?: number;
  step?: number;
} = {}) {
  const [zoom, setZoomState] = useState(initial);

  const setZoom = useCallback(
    (next: number) => {
      setZoomState(Math.max(min, Math.min(max, Math.round(next))));
    },
    [max, min]
  );

  const zoomIn = useCallback(() => {
    setZoomState((cur) => Math.min(max, cur + step));
  }, [max, step]);

  const zoomOut = useCallback(() => {
    setZoomState((cur) => Math.max(min, cur - step));
  }, [min, step]);

  const resetZoom = useCallback(() => {
    setZoomState(initial);
  }, [initial]);

  return {
    zoom,
    min,
    max,
    setZoom,
    zoomIn,
    zoomOut,
    resetZoom,
  };
}

export function useAutoFitZoom({
  availableWidth,
  baseWidth,
  min = 50,
  max = 220,
  step = 10,
  defaultFitWidth = true,
}: {
  availableWidth: number;
  baseWidth: number;
  min?: number;
  max?: number;
  step?: number;
  defaultFitWidth?: boolean;
}) {
  const [fitWidth, setFitWidthState] = useState<boolean>(defaultFitWidth);
  const [manualZoom, setManualZoomState] = useState<number>(100);

  const clampZoom = useCallback(
    (value: number) => Math.max(min, Math.min(max, Math.round(value))),
    [max, min]
  );

  const safeBase = Math.max(1, baseWidth);
  const safeAvail = Math.max(160, availableWidth);
  const autoZoom = clampZoom((safeAvail / safeBase) * 100);
  const zoom = fitWidth ? autoZoom : manualZoom;
  const contentWidth = fitWidth
    ? Math.round(safeAvail)
    : Math.max(120, Math.round(safeBase * (manualZoom / 100)));

  const setZoom = useCallback(
    (next: number) => {
      setFitWidthState(false);
      setManualZoomState(clampZoom(next));
    },
    [clampZoom]
  );

  const zoomOut = useCallback(() => {
    setFitWidthState(false);
    setManualZoomState(clampZoom(zoom - step));
  }, [clampZoom, step, zoom]);

  const zoomIn = useCallback(() => {
    setFitWidthState(false);
    setManualZoomState(clampZoom(zoom + step));
  }, [clampZoom, step, zoom]);

  const toggleFitWidth = useCallback(() => {
    setFitWidthState((prev) => {
      if (prev) {
        setManualZoomState(100);
        return false;
      }
      return true;
    });
  }, []);

  const resetZoom = useCallback(() => {
    setFitWidthState(true);
    setManualZoomState(100);
  }, []);

  const resetToActualSize = useCallback(() => {
    setFitWidthState(false);
    setManualZoomState(100);
  }, []);

  return {
    fitWidth,
    zoom,
    min,
    max,
    contentWidth,
    setFitWidth: setFitWidthState,
    setZoom,
    zoomIn,
    zoomOut,
    toggleFitWidth,
    resetZoom,
    resetToActualSize,
  };
}

export function useCollapsibleTree(initialExpandedIds: ReadonlyArray<string> = []) {
  const [expandedSet, setExpandedSet] = useState<Set<string>>(
    () => new Set(initialExpandedIds)
  );

  const isExpanded = useCallback(
    (nodeId: string) => expandedSet.has(nodeId),
    [expandedSet]
  );

  const toggleExpanded = useCallback((nodeId: string) => {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const expandMany = useCallback((ids: ReadonlyArray<string>) => {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.add(id);
      }
      return next;
    });
  }, []);

  const replaceExpanded = useCallback((ids: ReadonlyArray<string>) => {
    setExpandedSet(new Set(ids));
  }, []);

  return {
    expandedSet,
    isExpanded,
    toggleExpanded,
    expandMany,
    replaceExpanded,
  };
}

interface WheelGestureState {
  accum: number;
  lastEventAt: number;
  lastFlipAt: number;
  locked: boolean;
  lockedSign: number;
  prevAbsDelta: number;
  peakAbsAfterLock: number;
  minAbsAfterLock: number;
  hasDecayed: boolean;
}

function resetWheelGestureLock(st: WheelGestureState, clearSign = true) {
  st.accum = 0;
  st.locked = false;
  if (clearSign) {
    st.lockedSign = 0;
    st.prevAbsDelta = 0;
  }
  st.peakAbsAfterLock = 0;
  st.minAbsAfterLock = Number.POSITIVE_INFINITY;
  st.hasDecayed = false;
}

export function useWheelPager({
  currentIndex,
  pageCount,
  onPageChange,
}: {
  currentIndex: number;
  pageCount: number;
  onPageChange: (nextIndex: number) => void;
}) {
  const latestIndexRef = useRef(currentIndex);
  latestIndexRef.current = currentIndex;

  const stateRef = useRef<WheelGestureState>({
    accum: 0,
    lastEventAt: 0,
    lastFlipAt: 0,
    locked: false,
    lockedSign: 0,
    prevAbsDelta: 0,
    peakAbsAfterLock: 0,
    minAbsAfterLock: Number.POSITIVE_INFINITY,
    hasDecayed: false,
  });

  return useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if (pageCount <= 1 || e.ctrlKey || e.metaKey) return;

      const useHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const rawDelta = useHorizontal ? e.deltaX : e.deltaY;
      if (rawDelta === 0) return;

      const pixelDelta =
        e.deltaMode === 1
          ? rawDelta * 32
          : e.deltaMode === 2
            ? rawDelta * 320
            : rawDelta;
      const sign = Math.sign(pixelDelta);
      const absDelta = Math.abs(pixelDelta);
      const now = performance.now();
      const st = stateRef.current;
      const gap = now - st.lastEventAt;
      st.lastEventAt = now;

      const isDiscreteFastSpin =
        (e.deltaMode !== 0 || (absDelta >= 40 && Number.isInteger(rawDelta))) &&
        gap >= 18;

      if (
        gap >= 48 ||
        isDiscreteFastSpin ||
        (st.locked && sign !== st.lockedSign)
      ) {
        resetWheelGestureLock(st, true);
      } else if (st.accum !== 0 && Math.sign(st.accum) !== sign) {
        st.accum = 0;
      }

      if (st.locked) {
        const dtFlip = now - st.lastFlipAt;
        const isRising = absDelta > st.prevAbsDelta * 1.35 + 1.2;

        if (!st.hasDecayed && absDelta > st.peakAbsAfterLock) {
          st.peakAbsAfterLock = absDelta;
        }
        if (
          absDelta <= st.peakAbsAfterLock * 0.65 ||
          absDelta < st.prevAbsDelta
        ) {
          st.hasDecayed = true;
        }

        const isNewFlickSpike =
          dtFlip >= 80 &&
          st.hasDecayed &&
          isRising &&
          absDelta >= Math.max(4.5, st.minAbsAfterLock * 1.8 + 1.5);

        if (st.hasDecayed && !isNewFlickSpike) {
          st.minAbsAfterLock = Math.min(st.minAbsAfterLock, absDelta);
        }
        st.prevAbsDelta = absDelta;

        if (!isNewFlickSpike) return;
        resetWheelGestureLock(st, false);
      }

      st.prevAbsDelta = absDelta;
      st.accum += pixelDelta;

      if (Math.abs(st.accum) < 1.5) return;

      const curIdx = latestIndexRef.current;
      const nextIndex =
        sign > 0
          ? Math.min(pageCount - 1, curIdx + 1)
          : Math.max(0, curIdx - 1);

      st.accum = 0;
      st.locked = true;
      st.lockedSign = sign;
      st.lastFlipAt = now;
      st.peakAbsAfterLock = absDelta;
      st.minAbsAfterLock = Number.POSITIVE_INFINITY;
      st.hasDecayed = false;

      if (nextIndex !== curIdx) {
        latestIndexRef.current = nextIndex;
        onPageChange(nextIndex);
      }
    },
    [onPageChange, pageCount]
  );
}

export function useDiscretePager({
  active,
  currentIndex,
  pageCount,
  onPageChange,
}: {
  active: boolean;
  currentIndex: number;
  pageCount: number;
  onPageChange: (nextIndex: number) => void;
}) {
  useEffect(() => {
    if (!active || pageCount <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        target?.isContentEditable ||
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT"
      ) {
        return;
      }
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowRight" ||
        e.key === "PageDown"
      ) {
        e.preventDefault();
        onPageChange(Math.min(pageCount - 1, currentIndex + 1));
      } else if (
        e.key === "ArrowUp" ||
        e.key === "ArrowLeft" ||
        e.key === "PageUp"
      ) {
        e.preventDefault();
        onPageChange(Math.max(0, currentIndex - 1));
      } else if (e.key === "Home") {
        e.preventDefault();
        onPageChange(0);
      } else if (e.key === "End") {
        e.preventDefault();
        onPageChange(pageCount - 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, currentIndex, onPageChange, pageCount]);

  return useWheelPager({
    currentIndex,
    pageCount,
    onPageChange,
  });
}
