import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowsClockwise,
  Function as FunctionIcon,
  ShieldWarning,
} from "@phosphor-icons/react";
import {
  getLaunchContext,
  invoke,
  onOpenTarget,
  onSystemEnvChange,
  onVibeModeChange,
  onVibeSelectionClear,
  type CrabSystemEnv,
  type InvokeError,
  type WindowTarget,
} from "@crabui/sdk";
import {
  ArtifactFrame,
  ArtifactStatusBar,
  ArtifactToolbar,
  ArtifactWelcomeView,
  Button,
  SegmentedTabs,
  SurfaceBox,
  THEME_MAP,
  ThemeContext,
  ToolbarZoom,
  useZoomControls,
  type ArtifactWelcomeRecord,
} from "@crabui/ui";
import {
  SheetsFormatError,
  buildRowSummaryValue,
  colNumberToLetter,
  findIndexAtOffset,
  parseCellAddress,
  parseSpreadsheetFromBase64,
  resolveSheetCellView,
  type ParsedSheetData,
  type ParsedWorkbookData,
  type ResolvedSheetCellView,
} from "./sheetParser";

interface StatPathResult {
  path: string;
  name: string;
  is_directory: boolean;
  size: number;
  mtime_ms: number;
}

interface ReadFileResult {
  content: string;
  size: number;
}

type ActiveGridFocus =
  | {
      kind: "cell";
      row: number;
      col: number;
      range: string;
    }
  | {
      kind: "row";
      row: number;
      col: number;
      range: string;
    };

type ActiveSheetVibeSelection =
  | {
      kind: "cell";
      sheetId: string;
      sheetName: string;
      range: string;
      value: string;
    }
  | {
      kind: "row";
      sheetId: string;
      sheetName: string;
      row: number;
      range: string;
      value: string;
    };

const OVERSCAN_ROWS = 8;

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

function resolveInitialSheetIndex(
  sheets: ParsedSheetData[],
  target: WindowTarget | null | undefined
): number {
  const raw = target?.params?.sheet;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
    return Math.max(0, Math.min(sheets.length - 1, Math.floor(raw) - 1));
  }
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    const byName = sheets.findIndex(
      (s) => s.name === trimmed || s.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (byName >= 0) return byName;
    const asNum = Number.parseInt(trimmed, 10);
    if (Number.isFinite(asNum) && asNum >= 1) {
      return Math.max(0, Math.min(sheets.length - 1, asNum - 1));
    }
  }
  return 0;
}

function resolveInitialFocus(
  sheet: ParsedSheetData,
  target: WindowTarget | null | undefined
): ActiveGridFocus {
  const rawCell = target?.params?.cell;
  if (typeof rawCell === "string" && rawCell.trim()) {
    const parsed = parseCellAddress(rawCell);
    if (parsed) {
      const clampedRow = Math.max(1, Math.min(sheet.rowCount, parsed.row));
      const clampedCol = Math.max(1, Math.min(sheet.colCount, parsed.col));
      const resolved = resolveSheetCellView(sheet, clampedRow, clampedCol);
      return {
        kind: "cell",
        row: resolved.masterRow,
        col: resolved.masterCol,
        range: resolved.effectiveRange,
      };
    }
  }
  const first = resolveSheetCellView(sheet, 1, 1);
  return {
    kind: "cell",
    row: first.masterRow,
    col: first.masterCol,
    range: first.effectiveRange,
  };
}

export function SheetViewerApp() {
  const initialCtx = useMemo(() => getLaunchContext(), []);
  const [env, setEnv] = useState<CrabSystemEnv>(initialCtx.env);
  const [activePath, setActivePath] = useState<string | null>(
    initialCtx.target?.path ?? null
  );
  const [recentRecords, setRecentRecords] = useState<ArtifactWelcomeRecord[]>(
    []
  );

  const { zoom, min, max, zoomIn, zoomOut, resetZoom } = useZoomControls({
    initial: 100,
    min: 70,
    max: 150,
    step: 10,
  });

  const [loading, setLoading] = useState(Boolean(initialCtx.target?.path));
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [workbook, setWorkbook] = useState<ParsedWorkbookData | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [activeFocus, setActiveFocus] = useState<ActiveGridFocus>({
    kind: "cell",
    row: 1,
    col: 1,
    range: "A1",
  });

  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [activeVibeSelection, setActiveVibeSelection] =
    useState<ActiveSheetVibeSelection | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(560);

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const latestKnownMtimeRef = useRef(0);
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const activePathRef = useRef(activePath);
  activePathRef.current = activePath;
  const isEnRef = useRef(isEn);
  isEnRef.current = isEn;
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const sheets = workbook?.sheets ?? [];
  const clampedSheetIdx = Math.min(
    Math.max(0, sheetIdx),
    Math.max(0, sheets.length - 1)
  );
  const currentSheet = sheets[clampedSheetIdx] ?? null;

  const clearLocalVibeSelection = useCallback((notifyShell: boolean) => {
    const hadSelection = activeVibeSelectionRef.current !== null;
    activeVibeSelectionRef.current = null;
    setActiveVibeSelection(null);
    if (notifyShell && hadSelection) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      setEnv(nextEnv);
    });
    const offVibe = onVibeModeChange((enabled) => {
      vibeModeRef.current = enabled;
      setVibeMode(enabled);
      if (!enabled) {
        activeVibeSelectionRef.current = null;
        setActiveVibeSelection(null);
      }
    });
    const offClear = onVibeSelectionClear(() => {
      activeVibeSelectionRef.current = null;
      setActiveVibeSelection(null);
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
    };
  }, []);

  const refreshRecentList = useCallback(async () => {
    try {
      const res = await invoke<{ records: ArtifactWelcomeRecord[] }>(
        "ListRecentRecords"
      );
      if (Array.isArray(res?.records)) {
        setRecentRecords(res.records);
      }
    } catch {
      setRecentRecords([]);
    }
  }, []);

  const formatSheetsLoadError = useCallback((err: unknown): string => {
    if (err instanceof SheetsFormatError) {
      if (err.kind === "legacy_xls") {
        return isEnRef.current
          ? "Legacy binary .xls files are not supported. Please save the workbook as .xlsx or .csv."
          : "不支持旧版二进制 .xls 格式，请转换为 .xlsx 或 .csv 后再打开。";
      }
      if (err.kind === "invalid_csv") {
        return isEnRef.current
          ? "Unable to parse .csv spreadsheet content."
          : "无法解析该 .csv 表格文件内容。";
      }
      return isEnRef.current
        ? "Unable to parse .xlsx workbook structure."
        : "无法解析该 .xlsx 工作簿结构，文件可能已损坏。";
    }
    return err instanceof Error ? err.message : String(err);
  }, []);

  const loadTargetFile = useCallback(
    async (
      targetPath: string,
      options?: {
        backgroundReload?: boolean;
        target?: WindowTarget | null;
      }
    ) => {
      const isBackground = Boolean(options?.backgroundReload);
      const seq = ++loadSeqRef.current;
      clearLocalVibeSelection(true);
      setActivePath(targetPath);
      if (!isBackground) {
        setLoading(true);
      }
      setPermissionBlocked(false);
      setErrorMessage(null);

      try {
        const [statRes, readRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: targetPath }),
          invoke<ReadFileResult>("ReadFile", {
            path: targetPath,
            encoding: "base64",
          }),
        ]);
        if (seq !== loadSeqRef.current) return;

        const parsedWorkbook = await parseSpreadsheetFromBase64(
          readRes.content,
          statRes.path
        );
        if (seq !== loadSeqRef.current) return;

        latestKnownMtimeRef.current = statRes.mtime_ms;
        setWorkbook(parsedWorkbook);

        if (!isBackground) {
          const nextIdx = resolveInitialSheetIndex(
            parsedWorkbook.sheets,
            options?.target
          );
          const targetSheet =
            parsedWorkbook.sheets[nextIdx] ?? parsedWorkbook.sheets[0]!;
          setSheetIdx(nextIdx);
          setActiveFocus(resolveInitialFocus(targetSheet, options?.target));
          setScrollTop(0);
          if (gridScrollRef.current) {
            gridScrollRef.current.scrollTop = 0;
            gridScrollRef.current.scrollLeft = 0;
          }
        } else {
          setSheetIdx((prevIdx) => {
            const clamped = Math.min(
              Math.max(0, prevIdx),
              parsedWorkbook.sheets.length - 1
            );
            const targetSheet = parsedWorkbook.sheets[clamped]!;
            setActiveFocus((prevFocus) => {
              const safeRow = Math.max(
                1,
                Math.min(targetSheet.rowCount, prevFocus.row)
              );
              const safeCol = Math.max(
                1,
                Math.min(targetSheet.colCount, prevFocus.col)
              );
              if (prevFocus.kind === "row") {
                const lastLetter = colNumberToLetter(targetSheet.colCount);
                return {
                  kind: "row",
                  row: safeRow,
                  col: 1,
                  range: `A${safeRow}:${lastLetter}${safeRow}`,
                };
              }
              const resolved = resolveSheetCellView(
                targetSheet,
                safeRow,
                safeCol
              );
              return {
                kind: "cell",
                row: resolved.masterRow,
                col: resolved.masterCol,
                range: resolved.effectiveRange,
              };
            });
            return clamped;
          });
        }

        setLoading(false);

        await invoke("SetAppWindowState", {
          title: statRes.name,
          target: { path: statRes.path },
          close_guard: false,
        }).catch(() => undefined);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        setWorkbook(null);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          setErrorMessage(formatSheetsLoadError(err));
        }
      }
    },
    [clearLocalVibeSelection, formatSheetsLoadError]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadTargetFile(initialCtx.target.path, {
        target: initialCtx.target,
      });
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        if (
          target.path === activePathRef.current &&
          workbook &&
          (target.params?.sheet !== undefined || target.params?.cell !== undefined)
        ) {
          const nextIdx = resolveInitialSheetIndex(workbook.sheets, target);
          const nextSheet = workbook.sheets[nextIdx] ?? workbook.sheets[0]!;
          clearLocalVibeSelection(true);
          setSheetIdx(nextIdx);
          setActiveFocus(resolveInitialFocus(nextSheet, target));
          return;
        }
        void loadTargetFile(target.path, { target });
      } else {
        clearLocalVibeSelection(true);
        setActivePath(null);
        setWorkbook(null);
        void invoke("SetAppWindowState", { close_guard: false }).catch(
          () => undefined
        );
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [clearLocalVibeSelection, loadTargetFile, refreshRecentList, workbook]);

  useEffect(() => {
    if (!activePath || loading || permissionBlocked || errorMessage) return;

    let cancelled = false;
    const watchedPath = activePath;

    void (async () => {
      while (!cancelled) {
        try {
          const res = await invoke<{ changed: boolean }>("WaitPathChange", {
            path: watchedPath,
            timeout_seconds: 15,
          });
          if (cancelled || !res?.changed) continue;
          const statNow = await invoke<StatPathResult>("StatPath", {
            path: watchedPath,
          });
          if (cancelled) continue;
          if (
            latestKnownMtimeRef.current > 0 &&
            Math.abs(statNow.mtime_ms - latestKnownMtimeRef.current) <= 1
          ) {
            continue;
          }
          await loadTargetFile(watchedPath, { backgroundReload: true });
        } catch {
          if (cancelled) return;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePath, errorMessage, loadTargetFile, loading, permissionBlocked]);

  useLayoutEffect(() => {
    const scroller = gridScrollRef.current;
    if (!scroller) return;

    const measure = () => {
      const h = Math.max(160, scroller.clientHeight);
      setViewportHeight((prev) => (Math.abs(prev - h) < 0.5 ? prev : h));
    };
    measure();

    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [activePath, currentSheet?.id, errorMessage, loading, permissionBlocked]);

  const handleSelectSheetTab = useCallback(
    (selectedId: string) => {
      if (!workbook) return;
      const idx = workbook.sheets.findIndex((sh) => sh.id === selectedId);
      if (idx < 0 || idx === clampedSheetIdx) return;
      const targetSheet = workbook.sheets[idx]!;
      const firstCell = resolveSheetCellView(targetSheet, 1, 1);
      clearLocalVibeSelection(true);
      setSheetIdx(idx);
      setActiveFocus({
        kind: "cell",
        row: firstCell.masterRow,
        col: firstCell.masterCol,
        range: firstCell.effectiveRange,
      });
      setScrollTop(0);
      if (gridScrollRef.current) {
        gridScrollRef.current.scrollTop = 0;
        gridScrollRef.current.scrollLeft = 0;
      }
    },
    [clampedSheetIdx, clearLocalVibeSelection, workbook]
  );

  const handleCellClick = useCallback(
    (e: React.MouseEvent<HTMLTableCellElement>, cell: ResolvedSheetCellView) => {
      if (!currentSheet) return;
      setActiveFocus({
        kind: "cell",
        row: cell.masterRow,
        col: cell.masterCol,
        range: cell.effectiveRange,
      });

      if (!vibeModeRef.current) return;

      const sheetName = currentSheet.name;
      const range = cell.effectiveRange;
      const value = cell.displayText;
      const targetSummary = cell.formula
        ? `${sheetName}!${range}: ${value} (${cell.formula})`
        : value
          ? `${sheetName}!${range}: ${value}`
          : `${sheetName}!${range}`;

      const rect = e.currentTarget.getBoundingClientRect();
      const nextSel: ActiveSheetVibeSelection = {
        kind: "cell",
        sheetId: currentSheet.id,
        sheetName,
        range,
        value,
      };
      activeVibeSelectionRef.current = nextSel;
      setActiveVibeSelection(nextSel);

      const currentPath = activePathRef.current;
      void invoke("OpenVibeComment", {
        kind: "sheet-cell",
        ...(currentPath ? { source_path: currentPath } : {}),
        target_summary: targetSummary,
        anchor_rect: {
          x: rect.left,
          y: rect.top,
          width: Math.max(24, rect.width),
          height: Math.max(20, rect.height),
        },
        metadata: {
          sheet: sheetName,
          range,
          value,
        },
      }).catch(() => undefined);
    },
    [currentSheet]
  );

  const handleRowHeaderClick = useCallback(
    (e: React.MouseEvent<HTMLTableCellElement>, rowNum: number) => {
      if (!currentSheet) return;
      const lastColLetter = colNumberToLetter(currentSheet.colCount);
      const range = `A${rowNum}:${lastColLetter}${rowNum}`;

      setActiveFocus({
        kind: "row",
        row: rowNum,
        col: 1,
        range,
      });

      if (!vibeModeRef.current) return;

      const sheetName = currentSheet.name;
      const value = buildRowSummaryValue(currentSheet, rowNum);
      const rowLabel = isEnRef.current ? `Row ${rowNum}` : `第 ${rowNum} 行`;
      const targetSummary = value
        ? `${sheetName}!${range} (${rowLabel}): ${value}`
        : `${sheetName}!${range} (${rowLabel})`;

      const headerRect = e.currentTarget.getBoundingClientRect();
      const viewportRect = gridScrollRef.current?.getBoundingClientRect();
      const anchorWidth = viewportRect
        ? Math.max(
            48,
            Math.min(340, viewportRect.right - headerRect.left - 16)
          )
        : Math.max(48, headerRect.width);

      const nextSel: ActiveSheetVibeSelection = {
        kind: "row",
        sheetId: currentSheet.id,
        sheetName,
        row: rowNum,
        range,
        value,
      };
      activeVibeSelectionRef.current = nextSel;
      setActiveVibeSelection(nextSel);

      const currentPath = activePathRef.current;
      void invoke("OpenVibeComment", {
        kind: "sheet-cell",
        ...(currentPath ? { source_path: currentPath } : {}),
        target_summary: targetSummary,
        anchor_rect: {
          x: headerRect.left,
          y: headerRect.top,
          width: anchorWidth,
          height: Math.max(20, headerRect.height),
        },
        metadata: {
          sheet: sheetName,
          range,
          value,
        },
      }).catch(() => undefined);
    },
    [currentSheet]
  );

  const zoomScale = zoom / 100;

  const handleGridKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!currentSheet || e.altKey) return;
      const mod = e.ctrlKey || e.metaKey;
      let nextRow = activeFocus.row;
      let nextCol = activeFocus.col;

      const currentCell = resolveSheetCellView(
        currentSheet,
        activeFocus.row,
        activeFocus.col
      );
      const stepRowSpan = Math.max(1, currentCell.rowSpan);
      const stepColSpan = Math.max(1, currentCell.colSpan);

      if (mod && e.key === "Home") {
        e.preventDefault();
        nextRow = 1;
        nextCol = 1;
      } else if (mod && e.key === "End") {
        e.preventDefault();
        nextRow = currentSheet.rowCount;
        nextCol = currentSheet.colCount;
      } else if (mod) {
        return;
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        nextRow = Math.min(currentSheet.rowCount, activeFocus.row + stepRowSpan);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        nextRow = Math.max(1, activeFocus.row - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        nextCol = Math.min(currentSheet.colCount, activeFocus.col + stepColSpan);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        nextCol = Math.max(1, activeFocus.col - 1);
      } else if (e.key === "PageDown") {
        e.preventDefault();
        nextRow = Math.min(currentSheet.rowCount, activeFocus.row + 15);
      } else if (e.key === "PageUp") {
        e.preventDefault();
        nextRow = Math.max(1, activeFocus.row - 15);
      } else if (e.key === "Home") {
        e.preventDefault();
        nextCol = 1;
      } else if (e.key === "End") {
        e.preventDefault();
        nextCol = currentSheet.colCount;
      } else {
        return;
      }

      const target = resolveSheetCellView(currentSheet, nextRow, nextCol);
      setActiveFocus({
        kind: "cell",
        row: target.masterRow,
        col: target.masterCol,
        range: target.effectiveRange,
      });

      const scroller = gridScrollRef.current;
      if (scroller) {
        const headerH = Math.round(32 * zoomScale);
        const cellTop = Math.round(
          currentSheet.rowOffsets[target.masterRow - 1]! * zoomScale
        );
        const cellBottom = Math.round(
          currentSheet.rowOffsets[
            Math.min(
              currentSheet.rowCount,
              target.masterRow - 1 + Math.max(1, target.rowSpan)
            )
          ]! * zoomScale
        );
        const visibleTop = scroller.scrollTop;
        const visibleBottom = scroller.scrollTop + scroller.clientHeight - headerH;
        if (cellTop < visibleTop) {
          scroller.scrollTop = cellTop;
          setScrollTop(scroller.scrollTop);
        } else if (cellBottom > visibleBottom) {
          scroller.scrollTop = Math.max(0, cellBottom - (scroller.clientHeight - headerH));
          setScrollTop(scroller.scrollTop);
        }
      }
    },
    [activeFocus.col, activeFocus.row, currentSheet, zoomScale]
  );

  const formulaBarState = useMemo(() => {
    if (!currentSheet) {
      return { coordLabel: "A1", formulaOrValue: "" };
    }
    if (activeFocus.kind === "row") {
      const safeRow = Math.max(1, Math.min(currentSheet.rowCount, activeFocus.row));
      const lastCol = colNumberToLetter(currentSheet.colCount);
      return {
        coordLabel: `A${safeRow}:${lastCol}${safeRow}`,
        formulaOrValue: buildRowSummaryValue(currentSheet, safeRow),
      };
    }
    const safeRow = Math.max(1, Math.min(currentSheet.rowCount, activeFocus.row));
    const safeCol = Math.max(1, Math.min(currentSheet.colCount, activeFocus.col));
    const cell = resolveSheetCellView(currentSheet, safeRow, safeCol);
    return {
      coordLabel: cell.effectiveRange,
      formulaOrValue: cell.formula ?? cell.formulaOrRawText,
    };
  }, [activeFocus, currentSheet]);

  const virtualWindow = useMemo(() => {
    if (!currentSheet) {
      return {
        startRowIdx: 0,
        endRowIdx: -1,
        topSpacerPx: 0,
        bottomSpacerPx: 0,
        totalTableWidthPx: 0,
        rowHeaderWidthPx: 48,
        headerHeightPx: 32,
      };
    }

    const headerHeightPx = Math.round(32 * zoomScale);
    const digits = String(currentSheet.rowCount).length;
    const rowHeaderWidthPx = Math.max(
      44,
      Math.round((digits * 7.6 + 22) * zoomScale)
    );

    const unscaledScrollTop = Math.max(0, scrollTop / zoomScale);
    const unscaledViewH = Math.max(220, (viewportHeight - headerHeightPx) / zoomScale);

    const rawFirst = findIndexAtOffset(currentSheet.rowOffsets, unscaledScrollTop);
    const rawLast = findIndexAtOffset(
      currentSheet.rowOffsets,
      unscaledScrollTop + unscaledViewH
    );

    let startRowIdx = Math.max(0, rawFirst - OVERSCAN_ROWS);
    let endRowIdx = Math.min(
      currentSheet.rowCount - 1,
      rawLast + OVERSCAN_ROWS
    );

    // 若可视窗口截断了跨行合并单元格，必须将起止行扩展至完整包围该合并区，否则原生 rowSpan 会错位到相邻列
    if (currentSheet.merges.length > 0) {
      let expanded = true;
      let guard = 0;
      while (expanded && guard < 4) {
        expanded = false;
        guard += 1;
        for (const m of currentSheet.merges) {
          const mStart = m.top - 1;
          const mEnd = Math.min(currentSheet.rowCount - 1, m.bottom - 1);
          if (mStart <= endRowIdx && mEnd >= startRowIdx) {
            if (mStart < startRowIdx) {
              startRowIdx = Math.max(0, mStart);
              expanded = true;
            }
            if (mEnd > endRowIdx) {
              endRowIdx = mEnd;
              expanded = true;
            }
          }
        }
      }
    }

    const topSpacerPx = Math.round(
      currentSheet.rowOffsets[startRowIdx]! * zoomScale
    );
    const totalRowsPx = currentSheet.rowOffsets[currentSheet.rowCount]!;
    const endBottomOffset = currentSheet.rowOffsets[endRowIdx + 1] ?? totalRowsPx;
    const bottomSpacerPx = Math.max(
      0,
      Math.round((totalRowsPx - endBottomOffset) * zoomScale)
    );

    let colsWidthSum = rowHeaderWidthPx;
    for (const col of currentSheet.columns) {
      colsWidthSum += Math.round(col.widthPx * zoomScale);
    }

    return {
      startRowIdx,
      endRowIdx,
      topSpacerPx,
      bottomSpacerPx,
      totalTableWidthPx: colsWidthSum,
      rowHeaderWidthPx,
      headerHeightPx,
    };
  }, [currentSheet, scrollTop, viewportHeight, zoomScale]);

  const isDark = env.theme === "dark";
  const gridPaperBg = isDark ? "#151821" : "#FFFFFF";
  const headerCellBg = isDark ? "#1E2330" : "#F3F5F9";
  const focusTintBg = isDark
    ? "rgba(16, 185, 129, 0.14)"
    : "rgba(5, 150, 105, 0.08)";

  const renderedRows: React.ReactNode[] = [];
  if (currentSheet && virtualWindow.endRowIdx >= virtualWindow.startRowIdx) {
    for (
      let rIdx = virtualWindow.startRowIdx;
      rIdx <= virtualWindow.endRowIdx;
      rIdx += 1
    ) {
      const rowNum = rIdx + 1;
      const baseRowH = currentSheet.rowHeights[rIdx]!;
      if (baseRowH <= 0) continue;
      const rowHeightPx = Math.max(22, Math.round(baseRowH * zoomScale));

      const isVibeRowSelected =
        activeVibeSelection?.kind === "row" &&
        activeVibeSelection.sheetId === currentSheet.id &&
        activeVibeSelection.row === rowNum;
      const isFocusRowSelected =
        !vibeMode &&
        activeFocus.kind === "row" &&
        activeFocus.row === rowNum;
      const rowSelected = isVibeRowSelected || isFocusRowSelected;

      const cells: React.ReactNode[] = [];
      for (let c = 1; c <= currentSheet.colCount; c += 1) {
        const colSpec = currentSheet.columns[c - 1]!;
        if (colSpec.widthPx <= 0) continue;

        const cell = resolveSheetCellView(currentSheet, rowNum, c);
        if (cell.isMergedSlave) continue;

        const isVibeCellExact =
          activeVibeSelection?.kind === "cell" &&
          activeVibeSelection.sheetId === currentSheet.id &&
          activeVibeSelection.range === cell.effectiveRange;
        const isVibeHighlighted = isVibeCellExact || isVibeRowSelected;
        const isFocusedCell =
          !vibeMode &&
          activeFocus.kind === "cell" &&
          activeFocus.range === cell.effectiveRange;
        const cellAriaSelected = isVibeHighlighted || isFocusedCell || isFocusRowSelected;

        const st = cell.style;
        const cellBg = isVibeHighlighted
          ? theme.dangerSoftBg
          : isFocusedCell || isFocusRowSelected
            ? focusTintBg
            : st?.fillColor ?? gridPaperBg;

        let cellTextColor = theme.textPrimary;
        if (isVibeCellExact || isVibeRowSelected) {
          cellTextColor = theme.accentCoral;
        } else if (st?.textColor) {
          cellTextColor = st.textColor;
        } else if (st?.isHyperlink) {
          cellTextColor = isDark ? "#60A5FA" : "#2563EB";
        } else if (st?.fillColor && st.fillIsLight && isDark) {
          cellTextColor = "#111827";
        }

        const baseFontPx = st?.fontSizePx ?? 12.2;
        const scaledFontPx = Math.round(baseFontPx * zoomScale * 10) / 10;

        const textDecorations: string[] = [];
        if (st?.underline || st?.isHyperlink) textDecorations.push("underline");
        if (st?.strike) textDecorations.push("line-through");

        const cellLabel = cell.displayText
          ? `${cell.effectiveRange}: ${cell.displayText}`
          : cell.effectiveRange;

        cells.push(
          <td
            key={cell.address}
            role="gridcell"
            aria-colindex={c + 1}
            aria-rowspan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
            aria-colspan={cell.colSpan > 1 ? cell.colSpan : undefined}
            rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
            colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
            aria-selected={cellAriaSelected}
            aria-label={cellLabel}
            data-sheet-cell={cell.effectiveRange}
            onClick={(e) => handleCellClick(e, cell)}
            style={{
              padding: `${Math.round(5 * zoomScale)}px ${Math.round(9 * zoomScale)}px`,
              background: cellBg,
              color: cellTextColor,
              fontSize: scaledFontPx,
              fontWeight: st?.bold ? 750 : 520,
              fontStyle: st?.italic ? "italic" : "normal",
              textDecoration:
                textDecorations.length > 0
                  ? textDecorations.join(" ")
                  : "none",
              textAlign: st?.horizontalAlign ?? "left",
              verticalAlign: st?.verticalAlign ?? "middle",
              whiteSpace: st?.wrapText ? "pre-wrap" : "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              borderTop: st?.borderTop,
              borderLeft: st?.borderLeft,
              borderRight: st?.borderRight ?? `1px solid ${theme.divider}`,
              borderBottom: st?.borderBottom ?? `1px solid ${theme.divider}`,
              boxShadow: isVibeCellExact
                ? `inset 0 0 0 2px ${theme.accentCoral}`
                : isFocusedCell
                  ? "inset 0 0 0 1.6px #059669"
                  : undefined,
              cursor: "pointer",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <span>{cell.displayText}</span>
          </td>
        );
      }

      renderedRows.push(
        <tr
          key={rowNum}
          role="row"
          aria-rowindex={rowNum + 1}
          aria-selected={rowSelected}
          style={{ height: rowHeightPx }}
        >
          <th
            scope="row"
            role="rowheader"
            aria-colindex={1}
            aria-selected={rowSelected}
            data-sheet-row={rowNum}
            onClick={(e) => handleRowHeaderClick(e, rowNum)}
            style={{
              position: "sticky",
              left: 0,
              zIndex: 2,
              padding: `0 ${Math.round(6 * zoomScale)}px`,
              textAlign: "center",
              verticalAlign: "middle",
              fontSize: Math.round(11.6 * zoomScale * 10) / 10,
              fontWeight: rowSelected ? 780 : 680,
              fontFamily: "var(--crabui-font-mono)",
              color: isVibeRowSelected
                ? theme.accentCoral
                : isFocusRowSelected
                  ? "#059669"
                  : theme.textMuted,
              background: isVibeRowSelected
                ? theme.dangerSoftBg
                : isFocusRowSelected
                  ? focusTintBg
                  : headerCellBg,
              borderRight: `1px solid ${theme.divider}`,
              borderBottom: `1px solid ${theme.divider}`,
              boxShadow: isVibeRowSelected
                ? `inset 3px 0 0 ${theme.accentCoral}`
                : isFocusRowSelected
                  ? "inset 3px 0 0 #059669"
                  : undefined,
              cursor: "pointer",
              userSelect: "none",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {rowNum}
          </th>
          {cells}
        </tr>
      );
    }
  }

  return (
    <ThemeContext.Provider value={theme}>
      <div
        style={{
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: theme.windowInnerSheet.fill,
          fontFamily: env.font_family || "var(--crabui-font-sans)",
        }}
      >
        {activePath === null ? (
          <ArtifactWelcomeView
            appId="sheets"
            embedded
            records={recentRecords}
            locale={env.locale}
            onOpenRecord={(path) => {
              void loadTargetFile(path);
            }}
          />
        ) : permissionBlocked ? (
          <ArtifactFrame embedded>
            <div
              role="region"
              aria-label={t("目录访问受限", "Directory Access Restricted")}
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 24,
              }}
            >
              <SurfaceBox
                token={theme.inputWell}
                radius={18}
                style={{ width: "100%", maxWidth: 400 }}
                innerStyle={{
                  padding: "22px 24px 20px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  textAlign: "center",
                  gap: 12,
                }}
              >
                <ShieldWarning
                  size={30}
                  weight="duotone"
                  aria-hidden="true"
                  color={theme.accentCoral}
                />
                <div
                  style={{
                    fontSize: 13.8,
                    fontWeight: 770,
                    color: theme.textPrimary,
                  }}
                >
                  {t("目录访问权限未开启", "Directory Access Denied")}
                </div>
                <div
                  style={{
                    fontSize: 12.2,
                    lineHeight: 1.56,
                    color: theme.textSecondary,
                    wordBreak: "break-all",
                  }}
                >
                  {t(
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 表格」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Sheets and retry.`
                  )}
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  icon={
                    <ArrowsClockwise
                      size={12.5}
                      weight="bold"
                      aria-hidden="true"
                    />
                  }
                  onClick={() => void loadTargetFile(activePath)}
                >
                  {t("重试读取", "Retry")}
                </Button>
              </SurfaceBox>
            </div>
          </ArtifactFrame>
        ) : errorMessage ? (
          <ArtifactFrame embedded>
            <div
              role="alert"
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
                padding: 24,
                color: theme.textSecondary,
                fontSize: 12.8,
                textAlign: "center",
              }}
            >
              <span>{errorMessage}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadTargetFile(activePath)}
              >
                {t("重新加载", "Reload")}
              </Button>
            </div>
          </ArtifactFrame>
        ) : (
          <ArtifactFrame embedded>
            <ArtifactToolbar
              left={
                <>
                  <SurfaceBox
                    token={theme.pillControl}
                    radius={6.5}
                    style={{ height: 24, minWidth: 52, flexShrink: 0 }}
                    innerStyle={{
                      padding: "0 9px",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <div
                      role="textbox"
                      aria-readonly="true"
                      aria-label={t("选区坐标", "Cell Reference")}
                      data-sheet-coord="true"
                      style={{
                        fontSize: 12,
                        fontWeight: 780,
                        color: "#059669",
                        fontFamily: "var(--crabui-font-mono)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {formulaBarState.coordLabel}
                    </div>
                  </SurfaceBox>

                  <SurfaceBox
                    token={theme.inputWell}
                    radius={7}
                    style={{ height: 25, flex: 1, maxWidth: 480 }}
                    innerStyle={{
                      padding: "0 10px",
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      minWidth: 0,
                    }}
                  >
                    <FunctionIcon
                      size={12.5}
                      weight="bold"
                      aria-hidden="true"
                      color={theme.textMuted}
                      style={{ flexShrink: 0 }}
                    />
                    <div
                      role="textbox"
                      aria-readonly="true"
                      aria-label={t("公式栏", "Formula Bar")}
                      data-sheet-formula-bar="true"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontSize: 12,
                        fontFamily: "var(--crabui-font-mono)",
                        color: theme.textPrimary,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {formulaBarState.formulaOrValue}
                    </div>
                  </SurfaceBox>
                </>
              }
              right={
                <ToolbarZoom
                  zoom={zoom}
                  min={min}
                  max={max}
                  locale={env.locale}
                  onZoomOut={zoomOut}
                  onZoomIn={zoomIn}
                  onReset={resetZoom}
                />
              }
            />

            <div
              style={{
                flex: 1,
                minHeight: 0,
                padding: "8px 12px 10px",
                display: "flex",
                flexDirection: "column",
                background: isDark ? "#10131A" : "#F0F3F8",
              }}
            >
              {loading && !currentSheet ? (
                <div
                  role="status"
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 12.5,
                    color: theme.textMuted,
                  }}
                >
                  {t("正在解析表格...", "Loading spreadsheet...")}
                </div>
              ) : currentSheet ? (
                <div
                  ref={gridScrollRef}
                  tabIndex={0}
                  onScroll={(e) => {
                    setScrollTop(e.currentTarget.scrollTop);
                  }}
                  onKeyDown={handleGridKeyDown}
                  data-sheet-scroll-viewport="true"
                  style={{
                    flex: 1,
                    minHeight: 0,
                    overflow: "auto",
                    border: `1px solid ${theme.divider}`,
                    borderRadius: 8,
                    background: gridPaperBg,
                    outline: "none",
                  }}
                >
                  <table
                    role="grid"
                    aria-label={t(
                      `工作表 ${currentSheet.name}`,
                      `Worksheet ${currentSheet.name}`
                    )}
                    aria-rowcount={currentSheet.rowCount + 1}
                    aria-colcount={currentSheet.colCount + 1}
                    style={{
                      width: virtualWindow.totalTableWidthPx,
                      minWidth: "100%",
                      tableLayout: "fixed",
                      borderCollapse: "separate",
                      borderSpacing: 0,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    <colgroup>
                      <col
                        style={{ width: virtualWindow.rowHeaderWidthPx }}
                      />
                      {currentSheet.columns.map((col) =>
                        col.widthPx > 0 ? (
                          <col
                            key={col.colNumber}
                            style={{
                              width: Math.round(col.widthPx * zoomScale),
                            }}
                          />
                        ) : null
                      )}
                    </colgroup>

                    <thead>
                      <tr
                        role="row"
                        aria-rowindex={1}
                        style={{ height: virtualWindow.headerHeightPx }}
                      >
                        <th
                          scope="col"
                          role="columnheader"
                          aria-colindex={1}
                          aria-label={t("行号列", "Row Number")}
                          style={{
                            position: "sticky",
                            top: 0,
                            left: 0,
                            zIndex: 4,
                            padding: 0,
                            textAlign: "center",
                            verticalAlign: "middle",
                            fontSize: Math.round(11.6 * zoomScale * 10) / 10,
                            fontWeight: 760,
                            color: theme.textMuted,
                            background: headerCellBg,
                            borderRight: `1px solid ${theme.divider}`,
                            borderBottom: `1px solid ${theme.divider}`,
                            userSelect: "none",
                          }}
                        >
                          #
                        </th>
                        {currentSheet.columns.map((col) => {
                          if (col.widthPx <= 0) return null;
                          const isColActive =
                            !vibeMode &&
                            activeFocus.kind === "cell" &&
                            activeFocus.col === col.colNumber;
                          return (
                            <th
                              key={col.colNumber}
                              scope="col"
                              role="columnheader"
                              aria-colindex={col.colNumber + 1}
                              style={{
                                position: "sticky",
                                top: 0,
                                zIndex: 3,
                                padding: `0 ${Math.round(8 * zoomScale)}px`,
                                textAlign: "center",
                                verticalAlign: "middle",
                                fontSize: Math.round(12 * zoomScale * 10) / 10,
                                fontWeight: isColActive ? 800 : 730,
                                fontFamily: "var(--crabui-font-mono)",
                                color: isColActive
                                  ? "#059669"
                                  : theme.textSecondary,
                                background: isColActive
                                  ? focusTintBg
                                  : headerCellBg,
                                borderRight: `1px solid ${theme.divider}`,
                                borderBottom: `1px solid ${theme.divider}`,
                                whiteSpace: "nowrap",
                                userSelect: "none",
                              }}
                            >
                              {col.letter}
                            </th>
                          );
                        })}
                      </tr>
                    </thead>

                    <tbody>
                      {virtualWindow.topSpacerPx > 0 && (
                        <tr aria-hidden="true" role="presentation">
                          <td
                            colSpan={currentSheet.colCount + 1}
                            style={{
                              height: virtualWindow.topSpacerPx,
                              padding: 0,
                              border: "none",
                            }}
                          />
                        </tr>
                      )}

                      {renderedRows}

                      {virtualWindow.bottomSpacerPx > 0 && (
                        <tr aria-hidden="true" role="presentation">
                          <td
                            colSpan={currentSheet.colCount + 1}
                            style={{
                              height: virtualWindow.bottomSpacerPx,
                              padding: 0,
                              border: "none",
                            }}
                          />
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>

            <ArtifactStatusBar
              left={
                currentSheet ? (
                  <div
                    style={{
                      maxWidth: 460,
                      overflowX: "auto",
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    <SegmentedTabs
                      withRail={false}
                      activeTextColor="#059669"
                      ariaLabel={t("工作表标签栏", "Sheet Tabs")}
                      itemDataAttr="data-sheet-tab"
                      options={sheets.map((sh) => ({
                        id: sh.id,
                        label: sh.name,
                      }))}
                      value={currentSheet.id}
                      onChange={handleSelectSheetTab}
                    />
                  </div>
                ) : null
              }
              right={
                <span role="status">
                  {currentSheet
                    ? t(
                        `${currentSheet.rowCount} 行 × ${currentSheet.colCount} 列 · ${currentSheet.format.toUpperCase()} 只读预览`,
                        `${currentSheet.rowCount} rows × ${currentSheet.colCount} cols · Read-only ${currentSheet.format.toUpperCase()}`
                      )
                    : ""}
                  {activeVibeSelection && (
                    <span style={{ color: theme.accentCoral, fontWeight: 680 }}>
                      {" · "}
                      {t(
                        `Vibe 已选定 ${activeVibeSelection.sheetName}!${activeVibeSelection.range}`,
                        `Vibe selected ${activeVibeSelection.sheetName}!${activeVibeSelection.range}`
                      )}
                    </span>
                  )}
                  {!activeVibeSelection && vibeMode && (
                    <span style={{ color: theme.accentCoral, fontWeight: 640 }}>
                      {" · "}
                      {t("Vibe 模式已开启", "Vibe Mode Active")}
                    </span>
                  )}
                </span>
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
