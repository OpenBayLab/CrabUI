import DOMPurify from "dompurify";
import mermaid from "mermaid";

export type VectorFormat = "mermaid" | "svg";
export type VectorNodeType = "group" | "element";

export interface VectorTreeNode {
  nodeId: string;
  nodeType: VectorNodeType;
  label: string;
  tag: string;
  children: VectorTreeNode[];
}

export interface RenderedVectorDiagram {
  format: VectorFormat;
  sanitizedSvgHtml: string;
  artboardWidth: number;
  artboardHeight: number;
  tree: VectorTreeNode[];
  nodeMap: Map<string, VectorTreeNode>;
  groupCount: number;
  elementCount: number;
}

export type VectorErrorKind =
  | "empty_source"
  | "mermaid_syntax"
  | "invalid_svg"
  | "unsupported_ext";

export class VectorDiagramError extends Error {
  readonly kind: VectorErrorKind;
  readonly detail: string;

  constructor(kind: VectorErrorKind, detail: string) {
    super(detail);
    this.name = "VectorDiagramError";
    this.kind = kind;
    this.detail = detail;
  }
}

let mermaidSeq = 1;
let mermaidQueue: Promise<void> = Promise.resolve();

const NON_VISUAL_SVG_TAGS = new Set([
  "defs",
  "style",
  "title",
  "desc",
  "metadata",
  "clippath",
  "mask",
  "pattern",
  "lineargradient",
  "radialgradient",
  "stop",
  "filter",
  "marker",
  "symbol",
  "cursor",
  "script",
  "animate",
  "animatetransform",
  "animatemotion",
  "set",
  "mpath",
  "view",
]);

const LEAF_GRAPHICAL_SVG_TAGS = new Set([
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "path",
  "text",
  "image",
  "use",
  "foreignobject",
]);

const URL_BEARING_ATTRS = new Set([
  "href",
  "xlink:href",
  "src",
  "data",
  "action",
  "formaction",
  "poster",
]);

const IRI_FUNC_ATTRS = new Set([
  "fill",
  "stroke",
  "filter",
  "clip-path",
  "mask",
  "marker-start",
  "marker-mid",
  "marker-end",
]);

const MERMAID_RESERVED_WORDS = new Set([
  "subgraph",
  "end",
  "direction",
  "TB",
  "TD",
  "BT",
  "RL",
  "LR",
  "style",
  "classDef",
  "class",
  "click",
  "linkStyle",
  "state",
]);

export function resolveVectorFormat(filePath: string): VectorFormat {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
  if (ext === "mmd" || ext === "mermaid") return "mermaid";
  if (ext === "svg") return "svg";
  throw new VectorDiagramError(
    "unsupported_ext",
    `Unsupported vector extension: .${ext || "unknown"}`
  );
}

function isAllowedInlineUrl(rawValue: string): boolean {
  const trimmed = rawValue.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("#")) return true;
  if (/^data:image\//i.test(trimmed)) return true;
  return false;
}

function scrubInlineCssUrls(cssText: string): string {
  const withoutImport = cssText.replace(/@import\b[^;]*;?/gi, "");
  return withoutImport.replace(
    /url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi,
    (full, _quote: string, rawTarget: string) => {
      return isAllowedInlineUrl(rawTarget) ? full : "none";
    }
  );
}

// 挂载进 DOM 前必须彻底剥离非 # 锚点与非 data:image/ 的外链属性，否则浏览器会在 CSP 拦截前先发出 request 事件触发测试禁网告警
function sanitizeAndParseSvgRoot(
  rawMarkup: string,
  allowForeignObjectHtml: boolean
): SVGSVGElement {
  const cleanMarkup = DOMPurify.sanitize(rawMarkup, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: allowForeignObjectHtml
      ? [
          "use",
          "foreignObject",
          "div",
          "span",
          "p",
          "br",
          "b",
          "i",
          "strong",
          "em",
          "code",
        ]
      : ["use", "foreignObject"],
    ADD_ATTR: [
      "xmlns",
      "xmlns:xlink",
      "viewBox",
      "preserveAspectRatio",
      "transform",
      "data-id",
      "data-name",
      "data-label",
      "data-look",
      "data-node",
      "aria-label",
      "role",
    ],
    FORBID_TAGS: [
      "script",
      "iframe",
      "object",
      "embed",
      "applet",
      "form",
      "input",
      "button",
      "link",
      "meta",
      "base",
      "audio",
      "video",
    ],
  });

  const doc = new DOMParser().parseFromString(cleanMarkup, "text/html");
  const svgEl = doc.querySelector("svg");
  if (!svgEl) {
    throw new VectorDiagramError("invalid_svg", "Missing valid <svg> root element");
  }

  const allElements = [svgEl, ...Array.from(svgEl.querySelectorAll("*"))];
  for (const el of allElements) {
    const tagLower = el.tagName.toLowerCase();
    if (
      tagLower === "script" ||
      tagLower === "iframe" ||
      tagLower === "object" ||
      tagLower === "embed" ||
      tagLower === "link" ||
      tagLower === "meta" ||
      tagLower === "base"
    ) {
      el.remove();
      continue;
    }

    if (tagLower === "style" && el.textContent) {
      el.textContent = scrubInlineCssUrls(el.textContent);
    }

    for (const attr of Array.from(el.attributes)) {
      const nameLower = attr.name.toLowerCase();
      if (nameLower.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (URL_BEARING_ATTRS.has(nameLower)) {
        if (!isAllowedInlineUrl(attr.value)) {
          el.removeAttribute(attr.name);
        }
        continue;
      }
      if (IRI_FUNC_ATTRS.has(nameLower) && /url\(/i.test(attr.value)) {
        const cleaned = scrubInlineCssUrls(attr.value);
        if (cleaned === "none") {
          el.removeAttribute(attr.name);
        } else if (cleaned !== attr.value) {
          el.setAttribute(attr.name, cleaned);
        }
        continue;
      }
      if (nameLower === "style") {
        el.setAttribute(attr.name, scrubInlineCssUrls(attr.value));
      }
    }

    if (
      (tagLower === "image" || tagLower === "use") &&
      !el.hasAttribute("href") &&
      !el.hasAttribute("xlink:href")
    ) {
      el.remove();
    }
  }

  return svgEl;
}

function parseNumericSvgLength(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith("%")) return null;
  const match = /^([+-]?\d+(?:\.\d+)?)(?:px|pt)?$/i.exec(trimmed);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

function normalizeSvgArtboard(svgEl: SVGSVGElement): {
  artboardWidth: number;
  artboardHeight: number;
} {
  let artboardWidth = 640;
  let artboardHeight = 420;
  let hasValidViewBox = false;

  const rawViewBox = svgEl.getAttribute("viewBox");
  if (rawViewBox) {
    const nums = rawViewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (
      nums.length === 4 &&
      nums.every((n) => Number.isFinite(n)) &&
      nums[2]! > 0 &&
      nums[3]! > 0
    ) {
      artboardWidth = Math.max(24, Math.round(nums[2]!));
      artboardHeight = Math.max(24, Math.round(nums[3]!));
      hasValidViewBox = true;
    }
  }

  if (!hasValidViewBox) {
    const explicitW = parseNumericSvgLength(svgEl.getAttribute("width"));
    const explicitH = parseNumericSvgLength(svgEl.getAttribute("height"));
    if (explicitW && explicitH) {
      artboardWidth = Math.max(24, Math.round(explicitW));
      artboardHeight = Math.max(24, Math.round(explicitH));
    }
    svgEl.setAttribute("viewBox", `0 0 ${artboardWidth} ${artboardHeight}`);
  }

  svgEl.setAttribute("width", String(artboardWidth));
  svgEl.setAttribute("height", String(artboardHeight));
  svgEl.style.removeProperty("max-width");
  svgEl.style.display = "block";
  svgEl.style.overflow = "visible";

  return { artboardWidth, artboardHeight };
}

function collectTreeStats(roots: VectorTreeNode[]): {
  nodeMap: Map<string, VectorTreeNode>;
  groupCount: number;
  elementCount: number;
} {
  const nodeMap = new Map<string, VectorTreeNode>();
  let groupCount = 0;
  let elementCount = 0;

  const walk = (items: VectorTreeNode[]) => {
    for (const item of items) {
      nodeMap.set(item.nodeId, item);
      if (item.nodeType === "group") {
        groupCount += 1;
      } else {
        elementCount += 1;
      }
      if (item.children.length > 0) {
        walk(item.children);
      }
    }
  };
  walk(roots);

  return { nodeMap, groupCount, elementCount };
}

function findDirectChildText(parent: Element, childTagLower: string): string {
  for (const child of Array.from(parent.children)) {
    if (child.tagName.toLowerCase() === childTagLower) {
      const txt = (child.textContent ?? "").replace(/\s+/g, " ").trim();
      if (txt) return txt;
    }
  }
  return "";
}

function hasExplicitSvgNaming(el: Element): boolean {
  if (el.getAttribute("id")?.trim()) return true;
  if (el.getAttribute("aria-label")?.trim()) return true;
  if (el.getAttribute("data-name")?.trim()) return true;
  if (el.getAttribute("data-label")?.trim()) return true;
  if (el.getAttribute("inkscape:label")?.trim()) return true;
  if (el.getAttribute("serif:id")?.trim()) return true;
  if (findDirectChildText(el, "title")) return true;
  return false;
}

function deriveSvgElementLabel(
  el: Element,
  tagLower: string,
  nodeId: string
): string {
  const candidates = [
    el.getAttribute("aria-label"),
    el.getAttribute("data-name"),
    el.getAttribute("data-label"),
    el.getAttribute("inkscape:label"),
    el.getAttribute("serif:id"),
    findDirectChildText(el, "title"),
  ];
  for (const cand of candidates) {
    const trimmed = cand?.replace(/\s+/g, " ").trim();
    if (trimmed) return trimmed;
  }

  if (tagLower === "text") {
    const textBody = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (textBody) {
      return textBody.length > 42 ? `${textBody.slice(0, 42)}...` : textBody;
    }
  }

  const rawId = el.getAttribute("id")?.trim();
  if (rawId) return rawId;

  return `${tagLower} (${nodeId})`;
}

function extractSvgHierarchyAndAnnotate(svgRoot: SVGSVGElement): VectorTreeNode[] {
  const usedIds = new Set<string>();

  const allocateNodeId = (el: Element, domPath: string): string => {
    const rawId = el.getAttribute("id")?.trim();
    if (rawId && !usedIds.has(rawId)) {
      usedIds.add(rawId);
      return rawId;
    }
    if (!usedIds.has(domPath)) {
      usedIds.add(domPath);
      return domPath;
    }
    let suffix = 2;
    while (usedIds.has(`${domPath}_${suffix}`)) {
      suffix += 1;
    }
    const unique = `${domPath}_${suffix}`;
    usedIds.add(unique);
    return unique;
  };

  const walkChildren = (
    parentEl: Element,
    parentPath: string
  ): VectorTreeNode[] => {
    const result: VectorTreeNode[] = [];
    const tagCounters = new Map<string, number>();

    for (const child of Array.from(parentEl.children)) {
      const tagLower = child.tagName.toLowerCase();
      if (NON_VISUAL_SVG_TAGS.has(tagLower) || tagLower.startsWith("fe")) {
        continue;
      }
      const disp = child.getAttribute("display")?.trim().toLowerCase();
      if (disp === "none") continue;

      const idx = (tagCounters.get(tagLower) ?? 0) + 1;
      tagCounters.set(tagLower, idx);
      const childDomPath = parentPath
        ? `${parentPath}/${tagLower}[${idx}]`
        : `${tagLower}[${idx}]`;

      if (tagLower === "g" || tagLower === "svg" || tagLower === "switch") {
        const nestedNodes = walkChildren(child, childDomPath);
        if (nestedNodes.length === 0) {
          continue;
        }
        if (!hasExplicitSvgNaming(child) && nestedNodes.length === 1) {
          result.push(nestedNodes[0]!);
          continue;
        }
        const nodeId = allocateNodeId(child, childDomPath);
        const label = deriveSvgElementLabel(child, tagLower, nodeId);
        child.setAttribute("data-vector-id", nodeId);
        child.setAttribute("data-vector-type", "group");
        if (child instanceof SVGElement || child instanceof HTMLElement) {
          child.style.cursor = "pointer";
        }
        result.push({
          nodeId,
          nodeType: "group",
          label,
          tag: `<${tagLower}>`,
          children: nestedNodes,
        });
        continue;
      }

      if (LEAF_GRAPHICAL_SVG_TAGS.has(tagLower)) {
        const nodeId = allocateNodeId(child, childDomPath);
        const label = deriveSvgElementLabel(child, tagLower, nodeId);
        child.setAttribute("data-vector-id", nodeId);
        child.setAttribute("data-vector-type", "element");
        if (child instanceof SVGElement || child instanceof HTMLElement) {
          child.style.cursor = "pointer";
        }
        result.push({
          nodeId,
          nodeType: "element",
          label,
          tag: `<${tagLower}>`,
          children: [],
        });
      }
    }

    return result;
  };

  return walkChildren(svgRoot, "");
}

interface ParsedMermaidSubgraph {
  id: string;
  hasExplicitId: boolean;
  label: string;
  parentGroupId: string | null;
}

interface ParsedMermaidHierarchy {
  subgraphs: ParsedMermaidSubgraph[];
  nodeParentGroup: Map<string, string | null>;
  nodeSourceLabels: Map<string, string>;
}

function stripMermaidLineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length - 1; i += 1) {
    const ch = line[i];
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === "%" && line[i + 1] === "%" && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function extractInlineNodeLabel(restExpr: string): string | null {
  const trimmed = restExpr.trim();
  if (!trimmed) return null;
  const quotedMatch = /^[[({>/\\]+\s*"([^"]+)"/.exec(trimmed);
  if (quotedMatch?.[1]) return quotedMatch[1].trim();
  const singleQuotedMatch = /^[[({>/\\]+\s*'([^']+)'/.exec(trimmed);
  if (singleQuotedMatch?.[1]) return singleQuotedMatch[1].trim();
  const plainMatch = /^[[({]+\s*([^\]})]+?)\s*[\]})]+/.exec(trimmed);
  if (plainMatch?.[1]) {
    const cleaned = plainMatch[1].replace(/^["']|["']$/g, "").trim();
    if (cleaned) return cleaned;
  }
  return null;
}

function parseMermaidSourceHierarchy(source: string): ParsedMermaidHierarchy {
  const subgraphs: ParsedMermaidSubgraph[] = [];
  const subgraphIdSet = new Set<string>();
  const nodeParentGroup = new Map<string, string | null>();
  const nodeSourceLabels = new Map<string, string>();
  const stack: Array<{ id: string; kind: "subgraph" | "state" }> = [];

  const rawLines = source.replace(/\r\n/g, "\n").split("\n");
  let idx = 0;
  if (rawLines[0]?.trim() === "---") {
    idx = 1;
    while (idx < rawLines.length && rawLines[idx]?.trim() !== "---") {
      idx += 1;
    }
    idx += 1;
  }

  let autoSubIdx = 0;

  for (; idx < rawLines.length; idx += 1) {
    const trimmed = stripMermaidLineComment(rawLines[idx] ?? "").trim();
    if (!trimmed) continue;

    if (
      /^(?:flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|pie|gitGraph|mindmap|timeline|quadrantChart|xychart-beta|sankey-beta|block-beta)\b/i.test(
        trimmed
      )
    ) {
      continue;
    }

    if (/^subgraph\b/i.test(trimmed)) {
      const rest = trimmed.replace(/^subgraph\s+/i, "").trim();
      let explicitId: string | null = null;
      let label = rest;

      const idQuotedBracket = /^([A-Za-z0-9_.:-]+)\s*\[\s*"([^"]+)"\s*\]$/.exec(
        rest
      );
      const idSingleBracket = /^([A-Za-z0-9_.:-]+)\s*\[\s*'([^']+)'\s*\]$/.exec(
        rest
      );
      const idPlainBracket = /^([A-Za-z0-9_.:-]+)\s*\[\s*([^\]]+?)\s*\]$/.exec(
        rest
      );
      const onlyDoubleQuoted = /^"([^"]+)"$/.exec(rest);
      const onlySingleQuoted = /^'([^']+)'$/.exec(rest);
      const onlyIdent = /^([A-Za-z0-9_.:-]+)$/.exec(rest);

      if (idQuotedBracket) {
        explicitId = idQuotedBracket[1]!;
        label = idQuotedBracket[2]!.trim();
      } else if (idSingleBracket) {
        explicitId = idSingleBracket[1]!;
        label = idSingleBracket[2]!.trim();
      } else if (idPlainBracket) {
        explicitId = idPlainBracket[1]!;
        label = idPlainBracket[2]!.trim();
      } else if (onlyDoubleQuoted) {
        label = onlyDoubleQuoted[1]!.trim();
      } else if (onlySingleQuoted) {
        label = onlySingleQuoted[1]!.trim();
      } else if (onlyIdent) {
        explicitId = onlyIdent[1]!;
        label = onlyIdent[1]!;
      }

      const id = explicitId ?? `subGraph${autoSubIdx++}`;
      const parentGroupId =
        stack.length > 0 ? stack[stack.length - 1]!.id : null;
      subgraphs.push({
        id,
        hasExplicitId: explicitId !== null,
        label: label || id,
        parentGroupId,
      });
      subgraphIdSet.add(id);
      stack.push({ id, kind: "subgraph" });
      continue;
    }

    const compositeStateMatch =
      /^state\s+(?:"([^"]+)"\s+as\s+([A-Za-z0-9_.:-]+)|([A-Za-z0-9_.:-]+))\s*\{\s*$/.exec(
        trimmed
      );
    if (compositeStateMatch) {
      const id = (compositeStateMatch[2] ?? compositeStateMatch[3])!;
      const label = (compositeStateMatch[1] ?? id).trim();
      const parentGroupId =
        stack.length > 0 ? stack[stack.length - 1]!.id : null;
      subgraphs.push({
        id,
        hasExplicitId: true,
        label,
        parentGroupId,
      });
      subgraphIdSet.add(id);
      stack.push({ id, kind: "state" });
      continue;
    }

    if (/^end$/i.test(trimmed)) {
      if (stack.length > 0 && stack[stack.length - 1]!.kind === "subgraph") {
        stack.pop();
      }
      continue;
    }

    if (trimmed === "}") {
      if (stack.length > 0 && stack[stack.length - 1]!.kind === "state") {
        stack.pop();
      }
      continue;
    }

    if (
      /^(?:direction|classDef|class|style|linkStyle|click|accTitle|accDescr)\b/i.test(
        trimmed
      )
    ) {
      continue;
    }

    const currentGroupId =
      stack.length > 0 ? stack[stack.length - 1]!.id : null;

    const statements = trimmed.split(";");
    for (const rawStmt of statements) {
      const cleanedLinks = rawStmt
        .replace(/\|[^|]*\|/g, " ")
        .replace(/--\s*"[^"]*"\s*--+>/g, " --> ")
        .replace(/-\.\s*"[^"]*"\s*\.->/g, " -.-> ")
        .replace(/==\s*"[^"]*"\s*==+>/g, " ==> ");

      const parts = cleanedLinks.split(
        /\s*(?:<-->|<-\.->|<==>|---+>?|-\.+->|===+>?|~~~|--o|--x|o--o|x--x|&)\s*/
      );

      for (const rawPart of parts) {
        const part = rawPart.trim().replace(/:::[A-Za-z0-9_-]+$/, "").trim();
        if (!part) continue;
        const nodeMatch =
          /^([A-Za-z0-9_\u4e00-\u9fa5][A-Za-z0-9_.\u4e00-\u9fa5:-]*)(?:\s*([[({>/\\].*))?$/.exec(
            part
          );
        if (!nodeMatch) continue;
        const nodeId = nodeMatch[1]!;
        if (MERMAID_RESERVED_WORDS.has(nodeId) || subgraphIdSet.has(nodeId)) {
          continue;
        }
        if (!nodeParentGroup.has(nodeId)) {
          nodeParentGroup.set(nodeId, currentGroupId);
        } else if (
          nodeParentGroup.get(nodeId) === null &&
          currentGroupId !== null
        ) {
          nodeParentGroup.set(nodeId, currentGroupId);
        }
        if (nodeMatch[2]) {
          const parsedLabel = extractInlineNodeLabel(nodeMatch[2]);
          if (parsedLabel) {
            nodeSourceLabels.set(nodeId, parsedLabel);
          }
        }
      }
    }
  }

  for (const sgId of subgraphIdSet) {
    nodeParentGroup.delete(sgId);
  }

  return {
    subgraphs,
    nodeParentGroup,
    nodeSourceLabels,
  };
}

interface SvgBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function parseSvgTranslate(transformAttr: string | null): {
  tx: number;
  ty: number;
} {
  if (!transformAttr) return { tx: 0, ty: 0 };
  const match =
    /translate\(\s*([+-]?\d+(?:\.\d+)?)(?:[\s,]+([+-]?\d+(?:\.\d+)?))?\s*\)/i.exec(
      transformAttr
    );
  if (!match) return { tx: 0, ty: 0 };
  const tx = Number(match[1] ?? "0");
  const ty = Number(match[2] ?? "0");
  return {
    tx: Number.isFinite(tx) ? tx : 0,
    ty: Number.isFinite(ty) ? ty : 0,
  };
}

function readElementApproxBox(el: Element): SvgBox | null {
  const { tx, ty } = parseSvgTranslate(el.getAttribute("transform"));
  const rect = el.tagName.toLowerCase() === "rect" ? el : el.querySelector("rect");
  if (rect) {
    const rx = Number(rect.getAttribute("x") ?? "0");
    const ry = Number(rect.getAttribute("y") ?? "0");
    const rw = Number(rect.getAttribute("width") ?? "0");
    const rh = Number(rect.getAttribute("height") ?? "0");
    if (
      Number.isFinite(rx) &&
      Number.isFinite(ry) &&
      Number.isFinite(rw) &&
      Number.isFinite(rh) &&
      rw > 0 &&
      rh > 0
    ) {
      return { x: rx + tx, y: ry + ty, width: rw, height: rh };
    }
  }
  if (tx !== 0 || ty !== 0) {
    return { x: tx - 8, y: ty - 8, width: 16, height: 16 };
  }
  return null;
}

function boxStrictlyContains(outer: SvgBox, inner: SvgBox): boolean {
  const eps = 1.5;
  return (
    inner.x >= outer.x - eps &&
    inner.y >= outer.y - eps &&
    inner.x + inner.width <= outer.x + outer.width + eps &&
    inner.y + inner.height <= outer.y + outer.height + eps &&
    outer.width * outer.height > inner.width * inner.height + 4
  );
}

function boxContainsCenter(outer: SvgBox, target: SvgBox): boolean {
  const cx = target.x + target.width / 2;
  const cy = target.y + target.height / 2;
  return (
    cx >= outer.x &&
    cx <= outer.x + outer.width &&
    cy >= outer.y &&
    cy <= outer.y + outer.height
  );
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractRenderedText(el: Element | null): string {
  if (!el) return "";
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

// Mermaid SVG 将所有 .cluster 与 .node 扁平平铺在同级 <g> 容器下，需结合源码 subgraph 栈与几何包围盒还原真实嵌套树并修正簇叠放次序
function extractMermaidHierarchyAndAnnotate(
  svgRoot: SVGSVGElement,
  source: string,
  renderId: string
): VectorTreeNode[] {
  const parsed = parseMermaidSourceHierarchy(source);

  const clusterEls = Array.from(
    svgRoot.querySelectorAll<SVGGElement>("g.cluster, g.statediagram-cluster")
  );
  const clusterInfos = clusterEls.map((el, index) => {
    const dataId = el.getAttribute("data-id")?.trim() ?? "";
    const rawId = el.getAttribute("id")?.trim() ?? "";
    const labelEl =
      el.querySelector(".cluster-label") ??
      el.querySelector(".nodeLabel") ??
      el.querySelector("text");
    const labelText = extractRenderedText(labelEl);
    const box = readElementApproxBox(el);
    return {
      el,
      index,
      dataId,
      rawId,
      labelText,
      box,
      matched: false,
    };
  });

  interface ResolvedGroup {
    nodeId: string;
    label: string;
    parentGroupId: string | null;
    el: SVGGElement | null;
    box: SvgBox | null;
  }

  const resolvedGroups = new Map<string, ResolvedGroup>();
  const usedGroupIds = new Set<string>();

  for (const sg of parsed.subgraphs) {
    let matchedCluster =
      sg.hasExplicitId
        ? clusterInfos.find(
            (c) =>
              !c.matched &&
              (c.dataId === sg.id ||
                c.rawId === sg.id ||
                new RegExp(
                  `(?:^|-)${escapeRegExp(sg.id)}(?:-\\d+)?$`
                ).test(c.rawId))
          )
        : undefined;

    if (!matchedCluster && sg.label) {
      matchedCluster = clusterInfos.find(
        (c) => !c.matched && c.labelText === sg.label
      );
    }

    if (!matchedCluster) {
      matchedCluster = clusterInfos.find(
        (c) =>
          !c.matched &&
          (c.dataId === sg.id ||
            c.rawId === sg.id ||
            c.rawId.endsWith(`-${sg.id}`) ||
            new RegExp(`(?:^|-)${escapeRegExp(sg.id)}(?:-\\d+)?$`).test(
              c.rawId
            ))
      );
    }

    if (matchedCluster) {
      matchedCluster.matched = true;
    }

    const nodeId = sg.id;
    usedGroupIds.add(nodeId);
    resolvedGroups.set(nodeId, {
      nodeId,
      label: matchedCluster?.labelText || sg.label || nodeId,
      parentGroupId: sg.parentGroupId,
      el: matchedCluster?.el ?? null,
      box: matchedCluster?.box ?? null,
    });
  }

  for (const c of clusterInfos) {
    if (c.matched) continue;
    let baseId =
      c.dataId ||
      c.rawId
        .replace(new RegExp(`^${escapeRegExp(renderId)}-`), "")
        .replace(/^(?:flowchart|stateDiagram|cluster)-/, "")
        .replace(/-\d+$/, "") ||
      `cluster_${c.index + 1}`;
    if (usedGroupIds.has(baseId)) {
      baseId = `${baseId}_${c.index + 1}`;
    }
    usedGroupIds.add(baseId);
    resolvedGroups.set(baseId, {
      nodeId: baseId,
      label: c.labelText || baseId,
      parentGroupId: null,
      el: c.el,
      box: c.box,
    });
  }

  for (const grp of resolvedGroups.values()) {
    if (grp.parentGroupId !== null || !grp.box) continue;
    let bestParentId: string | null = null;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const candidate of resolvedGroups.values()) {
      if (candidate.nodeId === grp.nodeId || !candidate.box) continue;
      if (boxStrictlyContains(candidate.box, grp.box)) {
        const area = candidate.box.width * candidate.box.height;
        if (area < bestArea) {
          bestArea = area;
          bestParentId = candidate.nodeId;
        }
      }
    }
    if (bestParentId) {
      grp.parentGroupId = bestParentId;
    }
  }

  const getGroupDepth = (groupId: string): number => {
    let depth = 0;
    const seen = new Set<string>([groupId]);
    let cur = resolvedGroups.get(groupId)?.parentGroupId ?? null;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      depth += 1;
      cur = resolvedGroups.get(cur)?.parentGroupId ?? null;
    }
    return depth;
  };

  const groupsSortedOuterFirst = Array.from(resolvedGroups.values()).sort(
    (a, b) => getGroupDepth(a.nodeId) - getGroupDepth(b.nodeId)
  );
  const firstClusterParent = groupsSortedOuterFirst[0]?.el?.parentElement;
  if (
    firstClusterParent &&
    groupsSortedOuterFirst.every(
      (g) => !g.el || g.el.parentElement === firstClusterParent
    )
  ) {
    for (const grp of groupsSortedOuterFirst) {
      if (grp.el) {
        firstClusterParent.appendChild(grp.el);
      }
    }
  }

  for (const grp of resolvedGroups.values()) {
    if (grp.el) {
      grp.el.setAttribute("data-vector-id", grp.nodeId);
      grp.el.setAttribute("data-vector-type", "group");
      grp.el.style.cursor = "pointer";
    }
  }

  let candidateNodeEls = Array.from(
    svgRoot.querySelectorAll<SVGGElement>("g.node")
  ).filter(
    (el) =>
      !el.classList.contains("cluster") &&
      !el.classList.contains("statediagram-cluster") &&
      !el.closest("g.cluster-label") &&
      !el.closest("g.edgeLabel")
  );

  if (candidateNodeEls.length === 0) {
    candidateNodeEls = Array.from(
      svgRoot.querySelectorAll<SVGGElement>(
        "g.actor, g.classGroup, g.mindmap-node, g.pieCircle"
      )
    );
  }

  const usedNodeIds = new Set<string>(usedGroupIds);
  const sourceNodeIds = Array.from(parsed.nodeParentGroup.keys());

  interface ResolvedLeaf {
    nodeId: string;
    label: string;
    tag: string;
    parentGroupId: string | null;
  }
  const resolvedLeaves: ResolvedLeaf[] = [];

  for (let i = 0; i < candidateNodeEls.length; i += 1) {
    const el = candidateNodeEls[i]!;
    const dataId = el.getAttribute("data-id")?.trim() ?? "";
    const rawId = el.getAttribute("id")?.trim() ?? "";

    let logicalId = dataId;
    if (!logicalId) {
      const matchedSrcId = sourceNodeIds.find(
        (srcId) =>
          rawId === srcId ||
          new RegExp(
            `^(?:flowchart|state|classId|entity)-${escapeRegExp(srcId)}-\\d+$`
          ).test(rawId) ||
          new RegExp(`(?:^|-)${escapeRegExp(srcId)}-\\d+$`).test(rawId)
      );
      if (matchedSrcId) {
        logicalId = matchedSrcId;
      }
    }
    if (!logicalId) {
      logicalId =
        rawId
          .replace(new RegExp(`^${escapeRegExp(renderId)}-`), "")
          .replace(/^(?:flowchart|state|classId|entity)-/, "")
          .replace(/-\d+$/, "") || `node_${i + 1}`;
    }

    let finalNodeId = logicalId;
    if (usedNodeIds.has(finalNodeId)) {
      let suffix = 2;
      while (usedNodeIds.has(`${logicalId}_${suffix}`)) {
        suffix += 1;
      }
      finalNodeId = `${logicalId}_${suffix}`;
    }
    usedNodeIds.add(finalNodeId);

    const labelEl =
      el.querySelector(".nodeLabel") ??
      el.querySelector(".label") ??
      el.querySelector("text");
    const renderedLabel = extractRenderedText(labelEl);
    const label =
      renderedLabel ||
      parsed.nodeSourceLabels.get(logicalId) ||
      logicalId;

    let parentGroupId: string | null = null;
    if (parsed.nodeParentGroup.has(logicalId)) {
      const candidateParent = parsed.nodeParentGroup.get(logicalId) ?? null;
      if (candidateParent && resolvedGroups.has(candidateParent)) {
        parentGroupId = candidateParent;
      }
    }
    if (parentGroupId === null) {
      const nodeBox = readElementApproxBox(el);
      if (nodeBox) {
        let bestArea = Number.POSITIVE_INFINITY;
        for (const grp of resolvedGroups.values()) {
          if (grp.box && boxContainsCenter(grp.box, nodeBox)) {
            const area = grp.box.width * grp.box.height;
            if (area < bestArea) {
              bestArea = area;
              parentGroupId = grp.nodeId;
            }
          }
        }
      }
    }

    el.setAttribute("data-vector-id", finalNodeId);
    el.setAttribute("data-vector-type", "element");
    el.style.cursor = "pointer";

    resolvedLeaves.push({
      nodeId: finalNodeId,
      label,
      tag: "node",
      parentGroupId,
    });
  }

  const buildBranch = (parentGroupId: string | null): VectorTreeNode[] => {
    const items: VectorTreeNode[] = [];
    for (const grp of resolvedGroups.values()) {
      if (grp.parentGroupId !== parentGroupId) continue;
      items.push({
        nodeId: grp.nodeId,
        nodeType: "group",
        label: grp.label,
        tag: "subgraph",
        children: buildBranch(grp.nodeId),
      });
    }
    for (const leaf of resolvedLeaves) {
      if (leaf.parentGroupId !== parentGroupId) continue;
      items.push({
        nodeId: leaf.nodeId,
        nodeType: "element",
        label: leaf.label,
        tag: leaf.tag,
        children: [],
      });
    }
    return items;
  };

  return buildBranch(null);
}

function cleanupMermaidStrayDom(renderId: string): void {
  if (typeof document === "undefined") return;
  document.getElementById(renderId)?.remove();
  document.getElementById(`d${renderId}`)?.remove();
  for (const el of Array.from(
    document.querySelectorAll(`[id^="${renderId}"], [id^="d${renderId}"]`)
  )) {
    if (!el.closest("[data-vector-svg-host]")) {
      el.remove();
    }
  }
}

export async function renderVectorDiagram(params: {
  sourceText: string;
  filePath: string;
  themeMode: "light" | "dark";
}): Promise<RenderedVectorDiagram> {
  const format = resolveVectorFormat(params.filePath);
  const trimmed = params.sourceText.trim();
  if (!trimmed) {
    throw new VectorDiagramError("empty_source", "Vector file content is empty");
  }

  if (format === "svg") {
    if (!/<svg[\s>]/i.test(trimmed)) {
      throw new VectorDiagramError(
        "invalid_svg",
        "SVG file does not contain a valid <svg> element"
      );
    }
    const svgEl = sanitizeAndParseSvgRoot(trimmed, false);
    const { artboardWidth, artboardHeight } = normalizeSvgArtboard(svgEl);
    const tree = extractSvgHierarchyAndAnnotate(svgEl);
    const { nodeMap, groupCount, elementCount } = collectTreeStats(tree);
    return {
      format: "svg",
      sanitizedSvgHtml: svgEl.outerHTML,
      artboardWidth,
      artboardHeight,
      tree,
      nodeMap,
      groupCount,
      elementCount,
    };
  }

  const runMermaidRender = async (): Promise<RenderedVectorDiagram> => {
    const renderId = `crabui-vec-${mermaidSeq++}`;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: params.themeMode === "dark" ? "dark" : "default",
      htmlLabels: false,
      flowchart: {
        htmlLabels: false,
        useMaxWidth: false,
      },
    });

    let renderedSvg = "";
    try {
      await mermaid.parse(trimmed, { suppressErrors: false });
      const res = await mermaid.render(renderId, trimmed);
      renderedSvg = res.svg;
    } catch (err) {
      cleanupMermaidStrayDom(renderId);
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === "object" &&
              err !== null &&
              "str" in err &&
              typeof (err as { str?: unknown }).str === "string"
            ? (err as { str: string }).str
            : String(err);
      throw new VectorDiagramError("mermaid_syntax", rawMsg.trim());
    } finally {
      cleanupMermaidStrayDom(renderId);
    }

    const svgEl = sanitizeAndParseSvgRoot(renderedSvg, true);
    if (
      svgEl.getAttribute("aria-roledescription") === "error" ||
      svgEl.querySelector(".error-icon")
    ) {
      const errText = extractRenderedText(svgEl) || "Mermaid syntax error";
      throw new VectorDiagramError("mermaid_syntax", errText);
    }

    const { artboardWidth, artboardHeight } = normalizeSvgArtboard(svgEl);
    const tree = extractMermaidHierarchyAndAnnotate(svgEl, trimmed, renderId);
    const { nodeMap, groupCount, elementCount } = collectTreeStats(tree);

    return {
      format: "mermaid",
      sanitizedSvgHtml: svgEl.outerHTML,
      artboardWidth,
      artboardHeight,
      tree,
      nodeMap,
      groupCount,
      elementCount,
    };
  };

  const nextTask = mermaidQueue.then(runMermaidRender, runMermaidRender);
  mermaidQueue = nextTask.then(
    () => undefined,
    () => undefined
  );
  return nextTask;
}
