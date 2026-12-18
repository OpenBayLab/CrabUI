import * as ExcelJSModule from "exceljs";
import type {
  Alignment as ExcelAlignment,
  Border as ExcelBorder,
  Borders as ExcelBorders,
  Cell as ExcelCell,
  Color as ExcelColor,
  Fill as ExcelFill,
  Font as ExcelFont,
  Style as ExcelStyle,
  Workbook as ExcelWorkbook,
  Worksheet as ExcelWorksheet,
} from "exceljs";
import FormulaParserModule, {
  type FormulaCellPosition,
  type FormulaError as FormulaErrorInstance,
  type FormulaRangeReference,
  type FormulaVariableReference,
} from "fast-formula-parser";
import Papa from "papaparse";

export class SheetsFormatError extends Error {
  readonly kind: "legacy_xls" | "invalid_xlsx" | "invalid_csv";

  constructor(
    kind: "legacy_xls" | "invalid_xlsx" | "invalid_csv",
    message: string
  ) {
    super(message);
    this.name = "SheetsFormatError";
    this.kind = kind;
  }
}

export interface SheetCellVisualStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSizePx?: number;
  textColor?: string;
  fillColor?: string;
  fillIsLight?: boolean;
  horizontalAlign?: "left" | "center" | "right" | "justify";
  verticalAlign?: "top" | "middle" | "bottom";
  wrapText?: boolean;
  borderTop?: string;
  borderRight?: string;
  borderBottom?: string;
  borderLeft?: string;
  isHyperlink?: boolean;
}

export interface SheetMergeRegion {
  top: number;
  left: number;
  bottom: number;
  right: number;
  range: string;
}

export interface ParsedXlsxCellRecord {
  row: number;
  col: number;
  displayText: string;
  rawValueText: string;
  formula: string | null;
  formulaExpr: string | null;
  needsEval: boolean;
  evalValue: unknown;
  numFmt: string | null;
  style?: SheetCellVisualStyle;
  rowSpan: number;
  colSpan: number;
  mergeRange: string | null;
  mergedMasterKey: number | null;
}

export interface SheetColumnSpec {
  colNumber: number;
  letter: string;
  widthPx: number;
}

export interface ParsedSheetData {
  id: string;
  name: string;
  format: "xlsx" | "csv";
  rowCount: number;
  colCount: number;
  columns: SheetColumnSpec[];
  colOffsets: Float64Array;
  rowHeights: Float64Array;
  rowOffsets: Float64Array;
  merges: SheetMergeRegion[];
  xlsxCells?: Map<number, ParsedXlsxCellRecord>;
  csvRows?: string[][];
}

export interface ParsedWorkbookData {
  format: "xlsx" | "csv";
  sheets: ParsedSheetData[];
}

export interface ResolvedSheetCellView {
  row: number;
  col: number;
  address: string;
  effectiveRange: string;
  displayText: string;
  formulaOrRawText: string;
  formula: string | null;
  style?: SheetCellVisualStyle;
  rowSpan: number;
  colSpan: number;
  isMergedSlave: boolean;
  masterRow: number;
  masterCol: number;
}

const DEFAULT_ROW_HEIGHT_PX = 31;
const DEFAULT_COL_WIDTH_PX = 108;

const OFFICE_THEME_HEX: readonly string[] = [
  "FFFFFF",
  "000000",
  "E7E6E6",
  "44546A",
  "4472C4",
  "ED7D31",
  "A5A5A5",
  "FFC000",
  "5B9BD5",
  "70AD47",
];

type ExcelWorkbookCtor = new () => ExcelWorkbook;

function resolveExcelWorkbookCtor(): ExcelWorkbookCtor {
  const direct = (ExcelJSModule as unknown as { Workbook?: ExcelWorkbookCtor })
    .Workbook;
  if (direct) return direct;
  const fallback = (
    ExcelJSModule as unknown as {
      default?: { Workbook?: ExcelWorkbookCtor };
    }
  ).default?.Workbook;
  if (fallback) return fallback;
  throw new SheetsFormatError(
    "invalid_xlsx",
    "ExcelJS browser Workbook constructor unavailable"
  );
}

const FormulaParserCtor = (
  typeof FormulaParserModule === "function"
    ? FormulaParserModule
    : (
        FormulaParserModule as unknown as {
          default: typeof FormulaParserModule;
        }
      ).default
) as typeof FormulaParserModule;

export function colNumberToLetter(colNum: number): string {
  let n = Math.max(1, Math.floor(colNum));
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function colLetterToNumber(letters: string): number {
  const clean = letters.trim().toUpperCase();
  let acc = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    if (code < 65 || code > 90) return 0;
    acc = acc * 26 + (code - 64);
  }
  return acc;
}

export function formatCellAddress(row: number, col: number): string {
  return `${colNumberToLetter(col)}${row}`;
}

export function parseCellAddress(
  rawAddr: string
): { row: number; col: number } | null {
  const match = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]*)$/.exec(rawAddr.trim());
  if (!match) return null;
  const col = colLetterToNumber(match[1]!);
  const row = Number.parseInt(match[2]!, 10);
  if (col < 1 || row < 1 || !Number.isFinite(row)) return null;
  return { row, col };
}

function parseRangeString(
  rawRange: string
): { top: number; left: number; bottom: number; right: number } | null {
  const cleaned = rawRange.includes("!")
    ? rawRange.slice(rawRange.lastIndexOf("!") + 1)
    : rawRange;
  const parts = cleaned.split(":");
  if (parts.length === 1) {
    const single = parseCellAddress(parts[0]!);
    if (!single) return null;
    return {
      top: single.row,
      left: single.col,
      bottom: single.row,
      right: single.col,
    };
  }
  if (parts.length !== 2) return null;
  const start = parseCellAddress(parts[0]!);
  const end = parseCellAddress(parts[1]!);
  if (!start || !end) return null;
  return {
    top: Math.min(start.row, end.row),
    left: Math.min(start.col, end.col),
    bottom: Math.max(start.row, end.row),
    right: Math.max(start.col, end.col),
  };
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function hasOle2CompoundMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

function hasZipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function applyTintToRgb(
  r: number,
  g: number,
  b: number,
  tint: number
): [number, number, number] {
  if (!Number.isFinite(tint) || Math.abs(tint) < 1e-4) {
    return [r, g, b];
  }
  const adjust = (ch: number) => {
    if (tint < 0) {
      return Math.round(ch * (1 + tint));
    }
    return Math.round(ch * (1 - tint) + 255 * tint);
  };
  return [
    Math.max(0, Math.min(255, adjust(r))),
    Math.max(0, Math.min(255, adjust(g))),
    Math.max(0, Math.min(255, adjust(b))),
  ];
}

function resolveExcelColor(
  color: Partial<ExcelColor> | undefined
): { css: string; isLight: boolean } | null {
  if (!color) return null;

  let hex6: string | null = null;
  let alpha = 1;

  if (typeof color.argb === "string" && color.argb.trim()) {
    const clean = color.argb.trim().replace(/^#/, "");
    if (/^[0-9a-fA-F]{8}$/.test(clean)) {
      const a = Number.parseInt(clean.slice(0, 2), 16);
      if (a === 0) return null;
      alpha = a / 255;
      hex6 = clean.slice(2);
    } else if (/^[0-9a-fA-F]{6}$/.test(clean)) {
      hex6 = clean;
    }
  } else if (
    typeof color.theme === "number" &&
    color.theme >= 0 &&
    color.theme < OFFICE_THEME_HEX.length
  ) {
    hex6 = OFFICE_THEME_HEX[color.theme] ?? null;
  }

  if (!hex6) return null;

  let r = Number.parseInt(hex6.slice(0, 2), 16);
  let g = Number.parseInt(hex6.slice(2, 4), 16);
  let b = Number.parseInt(hex6.slice(4, 6), 16);

  const maybeTint = (color as { tint?: number }).tint;
  if (typeof maybeTint === "number") {
    [r, g, b] = applyTintToRgb(r, g, b, maybeTint);
  }

  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const isLight = luminance > 0.62 && alpha > 0.45;

  if (alpha < 0.995) {
    return {
      css: `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`,
      isLight,
    };
  }
  const toHex = (v: number) => v.toString(16).padStart(2, "0").toUpperCase();
  return {
    css: `#${toHex(r)}${toHex(g)}${toHex(b)}`,
    isLight,
  };
}

function resolveExcelBorderSide(
  side: Partial<ExcelBorder> | undefined
): string | undefined {
  if (!side || !side.style) return undefined;
  const resolvedColor = resolveExcelColor(side.color)?.css ?? "#94A3B8";
  switch (side.style) {
    case "thick":
      return `2.5px solid ${resolvedColor}`;
    case "medium":
      return `1.8px solid ${resolvedColor}`;
    case "double":
      return `3px double ${resolvedColor}`;
    case "dashed":
    case "mediumDashed":
      return `1px dashed ${resolvedColor}`;
    case "dotted":
    case "hair":
      return `1px dotted ${resolvedColor}`;
    default:
      return `1px solid ${resolvedColor}`;
  }
}

function extractVisualStyle(
  style: Partial<ExcelStyle> | undefined,
  isHyperlink: boolean,
  inferredAlign?: "left" | "center" | "right"
): SheetCellVisualStyle | undefined {
  if (!style && !isHyperlink && !inferredAlign) return undefined;

  const font: Partial<ExcelFont> | undefined = style?.font;
  const fill: ExcelFill | undefined = style?.fill;
  const alignment: Partial<ExcelAlignment> | undefined = style?.alignment;
  const border: Partial<ExcelBorders> | undefined = style?.border;

  let fillColor: string | undefined;
  let fillIsLight: boolean | undefined;
  if (fill) {
    if (fill.type === "pattern" && fill.pattern !== "none") {
      const resolved =
        resolveExcelColor(fill.fgColor) ?? resolveExcelColor(fill.bgColor);
      if (resolved) {
        fillColor = resolved.css;
        fillIsLight = resolved.isLight;
      }
    } else if (fill.type === "gradient" && fill.stops?.length > 0) {
      const resolved = resolveExcelColor(fill.stops[0]?.color);
      if (resolved) {
        fillColor = resolved.css;
        fillIsLight = resolved.isLight;
      }
    }
  }

  const fontColor = resolveExcelColor(font?.color)?.css;

  let horizontalAlign: SheetCellVisualStyle["horizontalAlign"] = inferredAlign;
  if (alignment?.horizontal) {
    if (
      alignment.horizontal === "center" ||
      alignment.horizontal === "centerContinuous"
    ) {
      horizontalAlign = "center";
    } else if (alignment.horizontal === "right") {
      horizontalAlign = "right";
    } else if (
      alignment.horizontal === "justify" ||
      alignment.horizontal === "distributed"
    ) {
      horizontalAlign = "justify";
    } else {
      horizontalAlign = "left";
    }
  }

  let verticalAlign: SheetCellVisualStyle["verticalAlign"];
  if (alignment?.vertical) {
    if (alignment.vertical === "top") verticalAlign = "top";
    else if (alignment.vertical === "bottom") verticalAlign = "bottom";
    else verticalAlign = "middle";
  }

  const fontSizePx =
    typeof font?.size === "number" && Number.isFinite(font.size) && font.size > 0
      ? Math.max(10, Math.min(32, Math.round(font.size * 1.12 * 10) / 10))
      : undefined;

  const borderTop = resolveExcelBorderSide(border?.top);
  const borderRight = resolveExcelBorderSide(border?.right);
  const borderBottom = resolveExcelBorderSide(border?.bottom);
  const borderLeft = resolveExcelBorderSide(border?.left);

  const hasUnderline = Boolean(
    font?.underline && font.underline !== "none"
  );

  const out: SheetCellVisualStyle = {
    ...(font?.bold ? { bold: true } : {}),
    ...(font?.italic ? { italic: true } : {}),
    ...(hasUnderline ? { underline: true } : {}),
    ...(font?.strike ? { strike: true } : {}),
    ...(fontSizePx ? { fontSizePx } : {}),
    ...(fontColor ? { textColor: fontColor } : {}),
    ...(fillColor ? { fillColor, fillIsLight } : {}),
    ...(horizontalAlign ? { horizontalAlign } : {}),
    ...(verticalAlign ? { verticalAlign } : {}),
    ...(alignment?.wrapText ? { wrapText: true } : {}),
    ...(borderTop ? { borderTop } : {}),
    ...(borderRight ? { borderRight } : {}),
    ...(borderBottom ? { borderBottom } : {}),
    ...(borderLeft ? { borderLeft } : {}),
    ...(isHyperlink ? { isHyperlink: true } : {}),
  };

  return Object.keys(out).length > 0 ? out : undefined;
}

function dateToExcelSerial(date: Date, date1904: boolean): number {
  const daysSinceEpoch = date.getTime() / 86400000;
  return daysSinceEpoch + (date1904 ? 24107 : 25569);
}

function formatIsoDateFallback(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const yyyy = date.getUTCFullYear();
  const mm = pad2(date.getUTCMonth() + 1);
  const dd = pad2(date.getUTCDate());
  const hh = date.getUTCHours();
  const mi = date.getUTCMinutes();
  const ss = date.getUTCSeconds();
  if (hh === 0 && mi === 0 && ss === 0) {
    return `${yyyy}-${mm}-${dd}`;
  }
  return `${yyyy}-${mm}-${dd} ${pad2(hh)}:${pad2(mi)}:${pad2(ss)}`;
}

function formatNumberClean(num: number): string {
  if (!Number.isFinite(num)) return "#NUM!";
  if (Object.is(num, -0)) return "0";
  if (Number.isInteger(num)) return String(num);
  return String(Number(num.toPrecision(12)));
}

function isFormulaErrorObject(
  val: unknown
): val is { error: string } | FormulaErrorInstance {
  return Boolean(
    val &&
      typeof val === "object" &&
      typeof (val as { error?: unknown }).error === "string"
  );
}

function formatEvaluatedCellDisplay(
  val: unknown,
  numFmt: string | null,
  date1904: boolean
): { displayText: string; rawText: string; inferredAlign?: "left" | "center" | "right" } {
  if (val === null || val === undefined || val === "") {
    return { displayText: "", rawText: "" };
  }

  if (isFormulaErrorObject(val)) {
    const code = val.error;
    return { displayText: code, rawText: code, inferredAlign: "center" };
  }

  if (typeof val === "boolean") {
    const text = val ? "TRUE" : "FALSE";
    return { displayText: text, rawText: text, inferredAlign: "center" };
  }

  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) {
      return { displayText: "#VALUE!", rawText: "#VALUE!", inferredAlign: "center" };
    }
    const rawText = formatIsoDateFallback(val);
    if (numFmt && numFmt.trim() && numFmt.trim().toLowerCase() !== "general") {
      try {
        const serial = dateToExcelSerial(val, date1904);
        const formatted = FormulaParserCtor.SSF.format(numFmt, serial, {
          date1904,
        });
        if (typeof formatted === "string" && formatted.length > 0) {
          return { displayText: formatted, rawText, inferredAlign: "right" };
        }
      } catch {
        return { displayText: rawText, rawText, inferredAlign: "right" };
      }
    }
    return { displayText: rawText, rawText, inferredAlign: "right" };
  }

  if (typeof val === "number") {
    const rawText = formatNumberClean(val);
    if (!Number.isFinite(val)) {
      return { displayText: "#NUM!", rawText: "#NUM!", inferredAlign: "center" };
    }
    if (numFmt && numFmt.trim() && numFmt.trim().toLowerCase() !== "general") {
      try {
        const formatted = FormulaParserCtor.SSF.format(numFmt, val, {
          date1904,
        });
        if (typeof formatted === "string" && formatted.length > 0) {
          return { displayText: formatted, rawText, inferredAlign: "right" };
        }
      } catch {
        return { displayText: rawText, rawText, inferredAlign: "right" };
      }
    }
    return { displayText: rawText, rawText, inferredAlign: "right" };
  }

  if (Array.isArray(val)) {
    const first = Array.isArray(val[0]) ? val[0][0] : val[0];
    return formatEvaluatedCellDisplay(first, numFmt, date1904);
  }

  const str = String(val);
  return { displayText: str, rawText: str };
}

function normalizePrimitiveForEvaluator(val: unknown, date1904: boolean): unknown {
  if (val === undefined || val === null) return null;
  if (typeof val === "number" || typeof val === "boolean" || typeof val === "string") {
    return val;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? FormulaParserCtor.FormulaError.VALUE : dateToExcelSerial(val, date1904);
  }
  if (isFormulaErrorObject(val)) {
    return (
      FormulaParserCtor.FormulaError.errorMap.get(val.error) ??
      new FormulaParserCtor.FormulaError(val.error)
    );
  }
  if (typeof val === "object") {
    const maybeRich = (val as { richText?: Array<{ text?: string }> }).richText;
    if (Array.isArray(maybeRich)) {
      return maybeRich.map((seg) => seg.text ?? "").join("");
    }
    const maybeHyperlink = val as { text?: unknown; hyperlink?: string };
    if (typeof maybeHyperlink.hyperlink === "string") {
      return typeof maybeHyperlink.text === "string"
        ? maybeHyperlink.text
        : maybeHyperlink.hyperlink;
    }
  }
  return String(val);
}

function unpackExcelCellRaw(
  cell: ExcelCell,
  date1904: boolean
): {
  formula: string | null;
  formulaExpr: string | null;
  needsEval: boolean;
  evalValue: unknown;
  displaySourceValue: unknown;
  isHyperlink: boolean;
} {
  const rawVal = cell.value;
  let formulaStr: string | null = null;

  try {
    if (typeof cell.formula === "string" && cell.formula.trim()) {
      formulaStr = cell.formula.trim();
    }
  } catch {
    formulaStr = null;
  }

  if (
    !formulaStr &&
    rawVal &&
    typeof rawVal === "object" &&
    !(rawVal instanceof Date)
  ) {
    const fObj = rawVal as { formula?: string; sharedFormula?: string };
    if (typeof fObj.formula === "string" && fObj.formula.trim()) {
      formulaStr = fObj.formula.trim();
    }
  }

  if (formulaStr) {
    const expr = formulaStr.startsWith("=")
      ? formulaStr.slice(1).trim()
      : formulaStr;
    const displayFormula = `=${expr}`;
    const rawResult =
      rawVal && typeof rawVal === "object" && "result" in rawVal
        ? (rawVal as { result?: unknown }).result
        : cell.result;

    if (rawResult === undefined || rawResult === null) {
      return {
        formula: displayFormula,
        formulaExpr: expr,
        needsEval: true,
        evalValue: null,
        displaySourceValue: null,
        isHyperlink: false,
      };
    }

    return {
      formula: displayFormula,
      formulaExpr: expr,
      needsEval: false,
      evalValue: normalizePrimitiveForEvaluator(rawResult, date1904),
      displaySourceValue: rawResult,
      isHyperlink: false,
    };
  }

  if (rawVal === null || rawVal === undefined) {
    return {
      formula: null,
      formulaExpr: null,
      needsEval: false,
      evalValue: null,
      displaySourceValue: null,
      isHyperlink: false,
    };
  }

  if (typeof rawVal === "object" && !(rawVal instanceof Date)) {
    const maybeRich = (rawVal as { richText?: Array<{ text?: string }> })
      .richText;
    if (Array.isArray(maybeRich)) {
      const joined = maybeRich.map((part) => part.text ?? "").join("");
      return {
        formula: null,
        formulaExpr: null,
        needsEval: false,
        evalValue: joined,
        displaySourceValue: joined,
        isHyperlink: false,
      };
    }
    const maybeLink = rawVal as { text?: unknown; hyperlink?: string };
    if (typeof maybeLink.hyperlink === "string") {
      const textVal =
        maybeLink.text &&
        typeof maybeLink.text === "object" &&
        Array.isArray((maybeLink.text as { richText?: Array<{ text?: string }> }).richText)
          ? (maybeLink.text as { richText: Array<{ text?: string }> }).richText
              .map((p) => p.text ?? "")
              .join("")
          : maybeLink.text ?? maybeLink.hyperlink;
      return {
        formula: null,
        formulaExpr: null,
        needsEval: false,
        evalValue: normalizePrimitiveForEvaluator(textVal, date1904),
        displaySourceValue: textVal,
        isHyperlink: true,
      };
    }
  }

  return {
    formula: null,
    formulaExpr: null,
    needsEval: false,
    evalValue: normalizePrimitiveForEvaluator(rawVal, date1904),
    displaySourceValue: rawVal,
    isHyperlink: Boolean(cell.isHyperlink),
  };
}

function buildPrefixOffsets(sizes: Float64Array): Float64Array {
  const offsets = new Float64Array(sizes.length + 1);
  let sum = 0;
  offsets[0] = 0;
  for (let i = 0; i < sizes.length; i += 1) {
    sum += sizes[i]!;
    offsets[i + 1] = sum;
  }
  return offsets;
}

export function findIndexAtOffset(
  offsets: Float64Array,
  targetPx: number
): number {
  const count = Math.max(0, offsets.length - 1);
  if (count <= 1 || targetPx <= 0) return 0;
  const total = offsets[count]!;
  if (targetPx >= total) return count - 1;

  let lo = 0;
  let hi = count - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const start = offsets[mid]!;
    const end = offsets[mid + 1]!;
    if (targetPx < start) {
      hi = mid - 1;
    } else if (targetPx >= end) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return Math.max(0, Math.min(count - 1, lo));
}

function buildDefinedNameMap(
  workbook: ExcelWorkbook,
  defaultSheetName: string
): Map<string, FormulaVariableReference> {
  const map = new Map<string, FormulaVariableReference>();
  const model = workbook.definedNames?.model;
  if (!Array.isArray(model)) return map;

  for (const item of model) {
    if (!item?.name || !Array.isArray(item.ranges) || item.ranges.length === 0) {
      continue;
    }
    const rawRef = item.ranges[0];
    if (typeof rawRef !== "string") continue;

    let sheetName = defaultSheetName;
    let rangePart = rawRef;
    const bangIdx = rawRef.lastIndexOf("!");
    if (bangIdx > 0) {
      sheetName = rawRef
        .slice(0, bangIdx)
        .trim()
        .replace(/^'|'$/g, "")
        .replace(/''/g, "'");
      rangePart = rawRef.slice(bangIdx + 1);
    }

    const parsed = parseRangeString(rangePart);
    if (!parsed) continue;

    if (parsed.top === parsed.bottom && parsed.left === parsed.right) {
      map.set(item.name.toUpperCase(), {
        sheet: sheetName,
        row: parsed.top,
        col: parsed.left,
      });
    } else {
      map.set(item.name.toUpperCase(), {
        sheet: sheetName,
        from: { row: parsed.top, col: parsed.left },
        to: { row: parsed.bottom, col: parsed.right },
      });
    }
  }
  return map;
}

function parseXlsxWorksheet(ws: ExcelWorksheet, index: number, date1904: boolean): {
  sheet: ParsedSheetData;
  uncachedCells: ParsedXlsxCellRecord[];
} {
  const merges: SheetMergeRegion[] = [];
  const rawMergeStrings = Array.isArray(ws.model?.merges)
    ? ws.model.merges
    : [];

  let maxRow = Math.max(1, ws.rowCount || 0, ws.dimensions?.bottom || 0);
  let maxCol = Math.max(1, ws.columnCount || 0, ws.dimensions?.right || 0);

  for (const mStr of rawMergeStrings) {
    if (typeof mStr !== "string") continue;
    const bounds = parseRangeString(mStr);
    if (!bounds) continue;
    const normalizedRange = `${formatCellAddress(bounds.top, bounds.left)}:${formatCellAddress(bounds.bottom, bounds.right)}`;
    merges.push({
      ...bounds,
      range: normalizedRange,
    });
    if (bounds.bottom > maxRow) maxRow = bounds.bottom;
    if (bounds.right > maxCol) maxCol = bounds.right;
  }

  let actualMaxRow = 0;
  let actualMaxCol = 0;

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (row.hasValues && rowNumber > actualMaxRow) {
      actualMaxRow = rowNumber;
    }
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const hasContent =
        cell.value !== null &&
        cell.value !== undefined &&
        cell.value !== "";
      const hasBorderOrFill = Boolean(
        cell.style?.fill ||
          cell.style?.border?.top ||
          cell.style?.border?.bottom ||
          cell.style?.border?.left ||
          cell.style?.border?.right
      );
      if (hasContent || hasBorderOrFill || cell.isMerged) {
        if (rowNumber > actualMaxRow) actualMaxRow = rowNumber;
        if (colNumber > actualMaxCol) actualMaxCol = colNumber;
      }
    });
  });

  for (const m of merges) {
    if (m.bottom > actualMaxRow) actualMaxRow = m.bottom;
    if (m.right > actualMaxCol) actualMaxCol = m.right;
  }

  const rowCount = Math.max(1, actualMaxRow || maxRow);
  const colCount = Math.max(1, actualMaxCol || maxCol);

  const defaultColChars = ws.properties?.defaultColWidth || 11.5;
  const columns: SheetColumnSpec[] = new Array(colCount);
  const colWidths = new Float64Array(colCount);
  for (let c = 1; c <= colCount; c += 1) {
    const colObj = ws.getColumn(c);
    const charW =
      typeof colObj?.width === "number" && colObj.width > 0
        ? colObj.width
        : defaultColChars;
    const widthPx = colObj?.hidden
      ? 0
      : Math.max(58, Math.min(420, Math.round(charW * 8.4 + 16)));
    columns[c - 1] = {
      colNumber: c,
      letter: colNumberToLetter(c),
      widthPx,
    };
    colWidths[c - 1] = widthPx;
  }

  const defaultRowPt = ws.properties?.defaultRowHeight || 20;
  const defaultRowPx = Math.max(
    26,
    Math.min(180, Math.round(defaultRowPt * 1.32 + 5))
  );
  const rowHeights = new Float64Array(rowCount);
  rowHeights.fill(defaultRowPx);

  const cellKey = (r: number, c: number) => (r - 1) * colCount + (c - 1);
  const xlsxCells = new Map<number, ParsedXlsxCellRecord>();
  const uncachedCells: ParsedXlsxCellRecord[] = [];

  ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    if (rowNumber < 1 || rowNumber > rowCount) return;
    if (row.hidden) {
      rowHeights[rowNumber - 1] = 0;
    } else if (typeof row.height === "number" && row.height > 0) {
      rowHeights[rowNumber - 1] = Math.max(
        24,
        Math.min(220, Math.round(row.height * 1.35 + 6))
      );
    }

    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      if (colNumber < 1 || colNumber > colCount) return;
      if (cell.isMerged && cell.master && cell.master !== cell) {
        return;
      }

      const unpacked = unpackExcelCellRaw(cell, date1904);
      const numFmt =
        typeof cell.numFmt === "string" && cell.numFmt.trim()
          ? cell.numFmt.trim()
          : null;

      const formatted = unpacked.needsEval
        ? { displayText: "", rawText: "", inferredAlign: undefined }
        : formatEvaluatedCellDisplay(
            unpacked.displaySourceValue,
            numFmt,
            date1904
          );

      const style = extractVisualStyle(
        cell.style,
        unpacked.isHyperlink,
        formatted.inferredAlign
      );

      if (
        !unpacked.formula &&
        formatted.displayText === "" &&
        !style &&
        !cell.isMerged
      ) {
        return;
      }

      const rec: ParsedXlsxCellRecord = {
        row: rowNumber,
        col: colNumber,
        displayText: formatted.displayText,
        rawValueText: formatted.rawText,
        formula: unpacked.formula,
        formulaExpr: unpacked.formulaExpr,
        needsEval: unpacked.needsEval,
        evalValue: unpacked.evalValue,
        numFmt,
        style,
        rowSpan: 1,
        colSpan: 1,
        mergeRange: null,
        mergedMasterKey: null,
      };

      xlsxCells.set(cellKey(rowNumber, colNumber), rec);
      if (rec.needsEval && rec.formulaExpr) {
        uncachedCells.push(rec);
      }
    });
  });

  for (const m of merges) {
    const masterK = cellKey(m.top, m.left);
    let masterRec = xlsxCells.get(masterK);
    if (!masterRec) {
      const masterCell = ws.findCell(m.top, m.left);
      const style = extractVisualStyle(masterCell?.style, false);
      masterRec = {
        row: m.top,
        col: m.left,
        displayText: "",
        rawValueText: "",
        formula: null,
        formulaExpr: null,
        needsEval: false,
        evalValue: null,
        numFmt: null,
        style,
        rowSpan: 1,
        colSpan: 1,
        mergeRange: null,
        mergedMasterKey: null,
      };
      xlsxCells.set(masterK, masterRec);
    }
    masterRec.rowSpan = m.bottom - m.top + 1;
    masterRec.colSpan = m.right - m.left + 1;
    masterRec.mergeRange = m.range;

    for (let r = m.top; r <= m.bottom; r += 1) {
      for (let c = m.left; c <= m.right; c += 1) {
        if (r === m.top && c === m.left) continue;
        const k = cellKey(r, c);
        xlsxCells.set(k, {
          row: r,
          col: c,
          displayText: "",
          rawValueText: "",
          formula: null,
          formulaExpr: null,
          needsEval: false,
          evalValue: null,
          numFmt: null,
          rowSpan: 0,
          colSpan: 0,
          mergeRange: m.range,
          mergedMasterKey: masterK,
        });
      }
    }
  }

  return {
    sheet: {
      id: `sheet-${index}-${ws.id ?? index}`,
      name: ws.name || `Sheet${index + 1}`,
      format: "xlsx",
      rowCount,
      colCount,
      columns,
      colOffsets: buildPrefixOffsets(colWidths),
      rowHeights,
      rowOffsets: buildPrefixOffsets(rowHeights),
      merges,
      xlsxCells,
    },
    uncachedCells,
  };
}

function evaluateUncachedWorkbookFormulas(
  sheets: ParsedSheetData[],
  pendingList: Array<{ sheet: ParsedSheetData; cell: ParsedXlsxCellRecord }>,
  definedNames: Map<string, FormulaVariableReference>,
  date1904: boolean
): void {
  if (pendingList.length === 0) return;

  const sheetByExact = new Map<string, ParsedSheetData>();
  const sheetByLower = new Map<string, ParsedSheetData>();
  for (const sh of sheets) {
    sheetByExact.set(sh.name, sh);
    sheetByLower.set(sh.name.toLowerCase(), sh);
  }

  const resolveSheet = (name: string | undefined): ParsedSheetData | undefined => {
    if (!name) return sheets[0];
    const clean = name.replace(/^'|'$/g, "").replace(/''/g, "'");
    return sheetByExact.get(clean) ?? sheetByLower.get(clean.toLowerCase());
  };

  // FormulaParser 在 parse() 期间直接覆写实例属性 this.position 与 this.parser.input；
  // 跨单元格递归求值（如 C6 引用同样无缓存的 B6）必须从实例池借用独立解析器以避免词法流互相踩踏。
  const parserPool: Array<InstanceType<typeof FormulaParserCtor>> = [];
  const evaluatingSet = new Set<string>();

  const readOrEvaluateCell = (
    targetSheet: ParsedSheetData | undefined,
    row: number,
    col: number
  ): unknown => {
    if (!targetSheet || !targetSheet.xlsxCells) return null;
    if (row < 1 || col < 1 || row > targetSheet.rowCount || col > targetSheet.colCount) {
      return null;
    }
    const key = (row - 1) * targetSheet.colCount + (col - 1);
    let rec = targetSheet.xlsxCells.get(key);
    if (!rec) return null;
    if (rec.mergedMasterKey !== null) {
      rec = targetSheet.xlsxCells.get(rec.mergedMasterKey);
      if (!rec) return null;
    }
    if (!rec.needsEval) {
      return rec.evalValue;
    }
    return evaluateSingleRecord(targetSheet, rec);
  };

  const acquireParser = (): InstanceType<typeof FormulaParserCtor> => {
    const idle = parserPool.pop();
    if (idle) return idle;
    return new FormulaParserCtor({
      functionsNeedContext: {
        WEBSERVICE: () => {
          throw FormulaParserCtor.FormulaError.VALUE;
        },
      },
      onVariable: (varName: string) => {
        return definedNames.get(varName.toUpperCase()) ?? null;
      },
      onCell: (ref: FormulaCellPosition) => {
        const sh = resolveSheet(ref.sheet);
        return readOrEvaluateCell(sh, ref.row, ref.col);
      },
      onRange: (ref: FormulaRangeReference) => {
        const sh = resolveSheet(ref.sheet);
        if (!sh) return [[null]];
        const fromRow = Math.max(1, ref.from.row ?? 1);
        const fromCol = Math.max(1, ref.from.col ?? 1);
        const rawToRow = ref.to.row ?? sh.rowCount;
        const rawToCol = ref.to.col ?? sh.colCount;
        const toRow = Math.min(rawToRow, Math.max(fromRow, sh.rowCount));
        const toCol = Math.min(rawToCol, Math.max(fromCol, sh.colCount));

        const matrix: unknown[][] = [];
        for (let r = fromRow; r <= toRow; r += 1) {
          const rowArr: unknown[] = [];
          for (let c = fromCol; c <= toCol; c += 1) {
            rowArr.push(readOrEvaluateCell(sh, r, c));
          }
          matrix.push(rowArr);
        }
        return matrix.length > 0 ? matrix : [[null]];
      },
    });
  };

  const evaluateSingleRecord = (
    sheet: ParsedSheetData,
    rec: ParsedXlsxCellRecord
  ): unknown => {
    if (!rec.needsEval || !rec.formulaExpr) {
      return rec.evalValue;
    }
    const visitId = `${sheet.id}:${rec.row}:${rec.col}`;
    if (evaluatingSet.has(visitId)) {
      return FormulaParserCtor.FormulaError.REF;
    }

    evaluatingSet.add(visitId);
    const parser = acquireParser();
    let computed: unknown;
    try {
      computed = parser.parse(rec.formulaExpr, {
        sheet: sheet.name,
        row: rec.row,
        col: rec.col,
      });
    } catch (err) {
      if (isFormulaErrorObject(err)) {
        computed = err;
      } else {
        computed = FormulaParserCtor.FormulaError.ERROR(
          err instanceof Error ? err.message : String(err)
        );
      }
    } finally {
      parserPool.push(parser);
      evaluatingSet.delete(visitId);
    }

    const normalizedEval =
      computed === undefined ? 0 : computed === null ? 0 : computed;
    rec.evalValue = normalizedEval;
    rec.needsEval = false;

    const formatted = formatEvaluatedCellDisplay(
      normalizedEval,
      rec.numFmt,
      date1904
    );
    rec.displayText = formatted.displayText;
    rec.rawValueText = formatted.rawText;
    if (formatted.inferredAlign && !rec.style?.horizontalAlign) {
      rec.style = {
        ...rec.style,
        horizontalAlign: formatted.inferredAlign,
      };
    }

    return rec.evalValue;
  };

  for (const item of pendingList) {
    evaluateSingleRecord(item.sheet, item.cell);
  }
}

export async function parseSpreadsheetFromBase64(
  base64Content: string,
  targetPath: string
): Promise<ParsedWorkbookData> {
  const lowerPath = targetPath.trim().toLowerCase();
  if (lowerPath.endsWith(".xls")) {
    throw new SheetsFormatError(
      "legacy_xls",
      "Legacy binary .xls files are not supported"
    );
  }

  const bytes = decodeBase64ToBytes(base64Content);
  if (hasOle2CompoundMagic(bytes)) {
    throw new SheetsFormatError(
      "legacy_xls",
      "OLE2 binary .xls files are not supported"
    );
  }

  if (lowerPath.endsWith(".csv")) {
    return parseCsvFromBytes(bytes, targetPath);
  }

  if (!hasZipMagic(bytes)) {
    throw new SheetsFormatError(
      "invalid_xlsx",
      "Invalid OOXML .xlsx archive header"
    );
  }

  try {
    const WorkbookCtor = resolveExcelWorkbookCtor();
    const wb = new WorkbookCtor();
    const arrayBuf = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    await wb.xlsx.load(arrayBuf as unknown as Parameters<typeof wb.xlsx.load>[0]);

    const allWorksheets = (wb.worksheets ?? []).filter(
      (ws): ws is ExcelWorksheet => Boolean(ws)
    );
    const visibleWorksheets = allWorksheets.filter(
      (ws) => ws.state !== "veryHidden" && ws.state !== "hidden"
    );
    const activeWorksheets =
      visibleWorksheets.length > 0 ? visibleWorksheets : allWorksheets;

    if (activeWorksheets.length === 0) {
      throw new SheetsFormatError(
        "invalid_xlsx",
        "Workbook contains no readable worksheets"
      );
    }

    const date1904 = Boolean(wb.properties?.date1904);
    const parsedSheets: ParsedSheetData[] = [];
    const pendingUncached: Array<{
      sheet: ParsedSheetData;
      cell: ParsedXlsxCellRecord;
    }> = [];

    activeWorksheets.forEach((ws, idx) => {
      const { sheet, uncachedCells } = parseXlsxWorksheet(ws, idx, date1904);
      parsedSheets.push(sheet);
      for (const cell of uncachedCells) {
        pendingUncached.push({ sheet, cell });
      }
    });

    const definedNames = buildDefinedNameMap(wb, parsedSheets[0]!.name);
    evaluateUncachedWorkbookFormulas(
      parsedSheets,
      pendingUncached,
      definedNames,
      date1904
    );

    return {
      format: "xlsx",
      sheets: parsedSheets,
    };
  } catch (err) {
    if (err instanceof SheetsFormatError) {
      throw err;
    }
    throw new SheetsFormatError(
      "invalid_xlsx",
      err instanceof Error ? err.message : "Unable to parse .xlsx workbook"
    );
  }
}

function parseCsvFromBytes(
  bytes: Uint8Array,
  targetPath: string
): ParsedWorkbookData {
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  const parsed = Papa.parse<string[]>(text, {
    skipEmptyLines: false,
  });

  const rows: string[][] = Array.isArray(parsed.data)
    ? parsed.data.map((r) => (Array.isArray(r) ? r.map((v) => String(v ?? "")) : []))
    : [];

  if (
    rows.length > 1 &&
    (text.endsWith("\n") || text.endsWith("\r")) &&
    rows[rows.length - 1]!.length === 1 &&
    rows[rows.length - 1]![0] === ""
  ) {
    rows.pop();
  }

  let maxCols = 1;
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i]!.length > maxCols) {
      maxCols = rows[i]!.length;
    }
  }
  const rowCount = Math.max(1, rows.length);
  const colCount = Math.max(1, maxCols);
  if (rows.length === 0) {
    rows.push([""]);
  }

  const sampleLimit = Math.min(rows.length, 64);
  const columns: SheetColumnSpec[] = new Array(colCount);
  const colWidths = new Float64Array(colCount);

  for (let c = 0; c < colCount; c += 1) {
    let maxCharWeight = 4;
    for (let r = 0; r < sampleLimit; r += 1) {
      const val = rows[r]?.[c] ?? "";
      let weight = 0;
      for (let k = 0; k < val.length && k < 48; k += 1) {
        weight += val.charCodeAt(k) > 0x7f ? 1.85 : 1;
      }
      if (weight > maxCharWeight) {
        maxCharWeight = weight;
      }
    }
    const widthPx = Math.max(
      76,
      Math.min(320, Math.round(maxCharWeight * 8.2 + 24))
    );
    columns[c] = {
      colNumber: c + 1,
      letter: colNumberToLetter(c + 1),
      widthPx: widthPx || DEFAULT_COL_WIDTH_PX,
    };
    colWidths[c] = columns[c]!.widthPx;
  }

  const rowHeights = new Float64Array(rowCount);
  rowHeights.fill(DEFAULT_ROW_HEIGHT_PX);

  const fileName = targetPath.split("/").pop() ?? "Sheet1.csv";
  const dotIdx = fileName.lastIndexOf(".");
  const sheetName =
    dotIdx > 0 ? fileName.slice(0, dotIdx).trim() || "Sheet1" : fileName;

  return {
    format: "csv",
    sheets: [
      {
        id: "csv-sheet-0",
        name: sheetName,
        format: "csv",
        rowCount,
        colCount,
        columns,
        colOffsets: buildPrefixOffsets(colWidths),
        rowHeights,
        rowOffsets: buildPrefixOffsets(rowHeights),
        merges: [],
        csvRows: rows,
      },
    ],
  };
}

export function resolveSheetCellView(
  sheet: ParsedSheetData,
  row: number,
  col: number
): ResolvedSheetCellView {
  const addr = formatCellAddress(row, col);

  if (sheet.format === "csv") {
    const val = sheet.csvRows?.[row - 1]?.[col - 1] ?? "";
    const trimmed = val.trim();
    const isNumeric =
      trimmed.length > 0 &&
      /^[-+]?(\d+(\.\d+)?|\.\d+)(%|[eE][-+]?\d+)?$/.test(trimmed);
    return {
      row,
      col,
      address: addr,
      effectiveRange: addr,
      displayText: val,
      formulaOrRawText: val,
      formula: null,
      style: isNumeric ? { horizontalAlign: "right" } : undefined,
      rowSpan: 1,
      colSpan: 1,
      isMergedSlave: false,
      masterRow: row,
      masterCol: col,
    };
  }

  const key = (row - 1) * sheet.colCount + (col - 1);
  const rec = sheet.xlsxCells?.get(key);
  if (!rec) {
    return {
      row,
      col,
      address: addr,
      effectiveRange: addr,
      displayText: "",
      formulaOrRawText: "",
      formula: null,
      rowSpan: 1,
      colSpan: 1,
      isMergedSlave: false,
      masterRow: row,
      masterCol: col,
    };
  }

  if (rec.mergedMasterKey !== null) {
    const master = sheet.xlsxCells?.get(rec.mergedMasterKey);
    if (master) {
      const masterAddr = formatCellAddress(master.row, master.col);
      return {
        row,
        col,
        address: addr,
        effectiveRange: master.mergeRange ?? masterAddr,
        displayText: master.displayText,
        formulaOrRawText: master.formula ?? master.rawValueText,
        formula: master.formula,
        style: master.style,
        rowSpan: 0,
        colSpan: 0,
        isMergedSlave: true,
        masterRow: master.row,
        masterCol: master.col,
      };
    }
  }

  return {
    row,
    col,
    address: addr,
    effectiveRange: rec.mergeRange ?? addr,
    displayText: rec.displayText,
    formulaOrRawText: rec.formula ?? rec.rawValueText,
    formula: rec.formula,
    style: rec.style,
    rowSpan: rec.rowSpan,
    colSpan: rec.colSpan,
    isMergedSlave: false,
    masterRow: row,
    masterCol: col,
  };
}

export function buildRowSummaryValue(
  sheet: ParsedSheetData,
  row: number
): string {
  const parts: string[] = [];
  let c = 1;
  while (c <= sheet.colCount) {
    const cell = resolveSheetCellView(sheet, row, c);
    if (cell.isMergedSlave) {
      const master = resolveSheetCellView(sheet, cell.masterRow, cell.masterCol);
      parts.push(master.displayText);
      c += Math.max(1, master.colSpan - (c - cell.masterCol));
    } else {
      parts.push(cell.displayText);
      c += Math.max(1, cell.colSpan);
    }
  }
  const joined = parts.join(" | ");
  return joined.length > 260 ? `${joined.slice(0, 257)}...` : joined;
}
