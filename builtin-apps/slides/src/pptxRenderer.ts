import {
  BASE_CSS,
  PptxPackage,
  PresentationDocument,
  renderPresentation,
  type ShapeInfo,
} from "@meshesha/pptxjs";
import DOMPurify from "dompurify";
import JSZip from "jszip";

type ShapeKind = ShapeInfo["kind"];

export interface SlideShapeSummary {
  shapeId: string;
  shapeName: string;
  kind: ShapeKind;
  text: string;
}

export interface RenderedSlideEntry {
  slideNumber: number;
  slideFile: string;
  title: string;
  notes: string;
  stageEl: HTMLElement;
  thumbEl: HTMLElement;
  shapes: SlideShapeSummary[];
}

export interface RenderedPptxDeck {
  widthPx: number;
  heightPx: number;
  aspectRatioLabel: string;
  styleCssText: string;
  slides: RenderedSlideEntry[];
}

export class SlidesFormatError extends Error {
  readonly kind: "legacy_ppt" | "keynote_unsupported" | "invalid_pptx";

  constructor(
    kind: "legacy_ppt" | "keynote_unsupported" | "invalid_pptx",
    message: string
  ) {
    super(message);
    this.name = "SlidesFormatError";
    this.kind = kind;
  }
}

const SKIPPED_NOTES_PLACEHOLDERS = new Set([
  "sldImg",
  "sldNum",
  "dt",
  "hdr",
  "ftr",
]);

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

function getXmlAttrByLocalName(el: Element, localName: string): string | null {
  for (let i = 0; i < el.attributes.length; i += 1) {
    const attr = el.attributes[i];
    if (attr && (attr.localName === localName || attr.name === localName)) {
      return attr.value;
    }
  }
  return null;
}

function findDirectChildByLocalName(
  parent: Element,
  localName: string
): Element | null {
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (child && child.localName === localName) {
      return child;
    }
  }
  return null;
}

function resolveZipRelativePath(fromFile: string, relTarget: string): string {
  if (relTarget.startsWith("/")) {
    return relTarget.replace(/^\/+/, "");
  }
  const baseParts = fromFile.split("/").slice(0, -1);
  for (const seg of relTarget.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return baseParts.join("/");
}

function formatAspectRatioLabel(width: number, height: number): string {
  if (!(width > 0) || !(height > 0)) return "16:9";
  const ratio = width / height;
  const presets: Array<[number, string]> = [
    [16 / 9, "16:9"],
    [16 / 10, "16:10"],
    [4 / 3, "4:3"],
    [3 / 2, "3:2"],
    [1, "1:1"],
  ];
  for (const [presetRatio, label] of presets) {
    if (Math.abs(ratio - presetRatio) <= 0.03) {
      return label;
    }
  }
  return `${ratio.toFixed(2)}:1`;
}

async function readPresentationAspectLabel(
  zip: JSZip,
  fallbackW: number,
  fallbackH: number
): Promise<string> {
  const presFile = zip.file("ppt/presentation.xml");
  if (!presFile) {
    return formatAspectRatioLabel(fallbackW, fallbackH);
  }
  try {
    const xmlText = await presFile.async("string");
    const xmlDoc = new DOMParser().parseFromString(xmlText, "application/xml");
    const allNodes = xmlDoc.getElementsByTagName("*");
    for (let i = 0; i < allNodes.length; i += 1) {
      const node = allNodes[i];
      if (node?.localName === "sldSz") {
        const cx = Number.parseInt(getXmlAttrByLocalName(node, "cx") ?? "", 10);
        const cy = Number.parseInt(getXmlAttrByLocalName(node, "cy") ?? "", 10);
        if (Number.isFinite(cx) && cx > 0 && Number.isFinite(cy) && cy > 0) {
          return formatAspectRatioLabel(cx, cy);
        }
      }
    }
  } catch {
    return formatAspectRatioLabel(fallbackW, fallbackH);
  }
  return formatAspectRatioLabel(fallbackW, fallbackH);
}

async function resolveNotesPartPath(
  zip: JSZip,
  slideFile: string,
  slideNumber: number
): Promise<string | null> {
  const slashIdx = slideFile.lastIndexOf("/");
  const dir = slashIdx >= 0 ? slideFile.slice(0, slashIdx + 1) : "";
  const base = slashIdx >= 0 ? slideFile.slice(slashIdx + 1) : slideFile;
  const relsPath = `${dir}_rels/${base}.rels`;
  const relsEntry = zip.file(relsPath);

  if (relsEntry) {
    try {
      const relsXml = await relsEntry.async("string");
      const doc = new DOMParser().parseFromString(relsXml, "application/xml");
      const nodes = doc.getElementsByTagName("*");
      for (let i = 0; i < nodes.length; i += 1) {
        const el = nodes[i];
        if (!el || el.localName !== "Relationship") continue;
        const relType = getXmlAttrByLocalName(el, "Type") ?? "";
        const targetMode = getXmlAttrByLocalName(el, "TargetMode") ?? "";
        const target = getXmlAttrByLocalName(el, "Target") ?? "";
        if (
          target &&
          targetMode !== "External" &&
          relType.endsWith("/notesSlide")
        ) {
          const resolved = resolveZipRelativePath(slideFile, target);
          if (zip.file(resolved)) {
            return resolved;
          }
        }
      }
    } catch {
      // fall through to numbered notesSlide lookup
    }
  }

  const fallbackPath = `ppt/notesSlides/notesSlide${slideNumber}.xml`;
  return zip.file(fallbackPath) ? fallbackPath : null;
}

function extractParagraphText(pEl: Element): string {
  let line = "";
  for (let i = 0; i < pEl.children.length; i += 1) {
    const child = pEl.children[i];
    if (!child) continue;
    if (child.localName === "r") {
      const tEl = findDirectChildByLocalName(child, "t");
      if (tEl?.textContent) {
        line += tEl.textContent;
      }
    } else if (child.localName === "br") {
      line += "\n";
    } else if (child.localName === "fld") {
      const fldType = (getXmlAttrByLocalName(child, "type") ?? "").toLowerCase();
      if (fldType.includes("slidenum") || fldType.includes("datetime")) {
        continue;
      }
      const tEl = findDirectChildByLocalName(child, "t");
      if (tEl?.textContent) {
        line += tEl.textContent;
      }
    }
  }
  return line;
}

async function extractSpeakerNotesFromZip(
  zip: JSZip,
  slideFile: string,
  slideNumber: number
): Promise<string> {
  const notesPath = await resolveNotesPartPath(zip, slideFile, slideNumber);
  if (!notesPath) return "";
  const notesFile = zip.file(notesPath);
  if (!notesFile) return "";

  const notesXml = await notesFile.async("string");
  const xmlDoc = new DOMParser().parseFromString(notesXml, "application/xml");
  const allNodes = xmlDoc.getElementsByTagName("*");
  let spTree: Element | null = null;
  for (let i = 0; i < allNodes.length; i += 1) {
    const node = allNodes[i];
    if (node?.localName === "spTree") {
      spTree = node;
      break;
    }
  }
  if (!spTree) return "";

  const paragraphs: string[] = [];
  for (let i = 0; i < spTree.children.length; i += 1) {
    const sp = spTree.children[i];
    if (!sp || sp.localName !== "sp") continue;

    const nvSpPr = findDirectChildByLocalName(sp, "nvSpPr");
    const nvPr = nvSpPr ? findDirectChildByLocalName(nvSpPr, "nvPr") : null;
    const ph = nvPr ? findDirectChildByLocalName(nvPr, "ph") : null;
    const phType = ph ? getXmlAttrByLocalName(ph, "type") : null;
    if (phType && SKIPPED_NOTES_PLACEHOLDERS.has(phType)) {
      continue;
    }

    const txBody = findDirectChildByLocalName(sp, "txBody");
    if (!txBody) continue;

    for (let j = 0; j < txBody.children.length; j += 1) {
      const child = txBody.children[j];
      if (child?.localName === "p") {
        paragraphs.push(extractParagraphText(child));
      }
    }
  }

  return paragraphs.join("\n").replace(/^\s*\n+|\n+\s*$/g, "").trim();
}

async function extractSlideImageAltMap(
  zip: JSZip,
  slideFile: string
): Promise<Map<string, string>> {
  const altByShapeId = new Map<string, string>();
  const entry = zip.file(slideFile);
  if (!entry) return altByShapeId;
  try {
    const xmlText = await entry.async("string");
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const allNodes = doc.getElementsByTagName("*");
    for (let i = 0; i < allNodes.length; i += 1) {
      const el = allNodes[i];
      if (!el || el.localName !== "pic") continue;
      const nvPicPr = findDirectChildByLocalName(el, "nvPicPr");
      const cNvPr = nvPicPr ? findDirectChildByLocalName(nvPicPr, "cNvPr") : null;
      if (!cNvPr) continue;
      const id = getXmlAttrByLocalName(cNvPr, "id")?.trim() ?? "";
      const descr = (
        getXmlAttrByLocalName(cNvPr, "descr") ??
        getXmlAttrByLocalName(cNvPr, "title") ??
        getXmlAttrByLocalName(cNvPr, "name") ??
        ""
      ).trim();
      if (id && descr) {
        altByShapeId.set(id, descr);
      }
    }
  } catch {
    return altByShapeId;
  }
  return altByShapeId;
}

function sanitizeAndAdaptSlideCss(rawCss: string): string {
  const withoutImports = rawCss.replace(/@import\b[^;]*;?/gi, "");
  // 阻断任何非内嵌 data: 的 CSS url(...) 资源请求，杜绝外网与越界探测
  const withoutExternalUrls = withoutImports.replace(
    /url\(\s*(['"]?)(?!data:)[^)'"]*\1\s*\)/gi,
    "none"
  );
  return withoutExternalUrls.replace(
    /(@font-face\s*\{[^}]*\})|(font-family\s*:\s*)([^;}]+)(?=[;}])/gi,
    (
      match,
      fontFaceBlock: string | undefined,
      prefix: string,
      value: string
    ) => {
      if (fontFaceBlock) return fontFaceBlock;
      const trimmedVal = value.trim();
      if (
        trimmedVal === "inherit" ||
        trimmedVal.includes("--crabui-font-sans")
      ) {
        return match;
      }
      return `${prefix}${trimmedVal}, var(--crabui-font-sans)`;
    }
  );
}

function scrubSlideDomAndApplyFontFallback(slideEl: HTMLElement): void {
  const mediaEls = slideEl.querySelectorAll(
    "img, image, video, audio, source, use"
  );
  for (const el of Array.from(mediaEls)) {
    for (const attr of ["src", "href", "xlink:href"]) {
      const val = el.getAttribute(attr);
      if (val !== null) {
        const trimmed = val.trim();
        if (!trimmed.startsWith("data:") && !trimmed.startsWith("#")) {
          el.removeAttribute(attr);
        }
      }
    }
  }

  DOMPurify.sanitize(slideEl, {
    IN_PLACE: true,
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    ADD_ATTR: ["xlink:href", "data-pptx-slide-link"],
    FORBID_TAGS: [
      "script",
      "iframe",
      "object",
      "embed",
      "form",
      "meta",
      "link",
      "base",
      "video",
      "audio",
    ],
    FORBID_ATTR: [
      "onerror",
      "onload",
      "onclick",
      "ondblclick",
      "onmousedown",
      "onmouseup",
      "onmouseover",
      "onfocus",
      "onblur",
      "srcdoc",
    ],
  });

  const anchors = slideEl.querySelectorAll<HTMLAnchorElement>("a");
  for (const anchor of Array.from(anchors)) {
    anchor.removeAttribute("target");
    anchor.setAttribute("rel", "noopener noreferrer");
    if (anchor.hasAttribute("data-pptx-slide-link")) continue;
    const rawHref = anchor.getAttribute("href")?.trim() ?? "";
    if (!rawHref || rawHref.startsWith("#")) continue;
    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        anchor.removeAttribute("href");
      }
    } catch {
      anchor.removeAttribute("href");
    }
  }

  slideEl.style.margin = "0";
  if (!slideEl.style.fontFamily.includes("--crabui-font-sans")) {
    slideEl.style.fontFamily = slideEl.style.fontFamily
      ? `${slideEl.style.fontFamily}, var(--crabui-font-sans)`
      : "var(--crabui-font-sans)";
  }

  const allElements = slideEl.querySelectorAll<HTMLElement>("*");
  for (const el of Array.from(allElements)) {
    const inlineFont = el.style?.fontFamily;
    if (
      inlineFont &&
      inlineFont !== "inherit" &&
      !inlineFont.includes("--crabui-font-sans")
    ) {
      el.style.fontFamily = `${inlineFont}, var(--crabui-font-sans)`;
    }
  }
}

function normalizeInlineText(raw: string): string {
  return raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function annotateSlideShapes(
  slideEl: HTMLElement,
  docShapes: ShapeInfo[],
  imageAltMap: Map<string, string>
): { shapes: SlideShapeSummary[]; title: string } {
  const shapesById = new Map<string, ShapeInfo[]>();
  for (const info of docShapes) {
    if (!info.id) continue;
    const bucket = shapesById.get(info.id);
    if (bucket) {
      bucket.push(info);
    } else {
      shapesById.set(info.id, [info]);
    }
  }

  const wrappers = Array.from(
    slideEl.querySelectorAll<HTMLElement>(
      ":scope > .pptx-shape, :scope > [class^='slide-background-'] > .pptx-shape"
    )
  );

  const usedShapeIds = new Set<string>();
  const summaries: SlideShapeSummary[] = [];
  let resolvedTitle = "";
  let firstNonEmptyText = "";

  for (let seq = 0; seq < wrappers.length; seq += 1) {
    const wrapper = wrappers[seq];
    if (!wrapper) continue;

    const rawId = wrapper.getAttribute("data-shape-id")?.trim() ?? "";
    const idQueue = rawId ? shapesById.get(rawId) : undefined;
    const matchedInfo =
      (idQueue && idQueue.length > 0 ? idQueue.shift() : undefined) ??
      docShapes[seq];

    const baseId = rawId || matchedInfo?.id || `shape-${seq + 1}`;
    const shapeId = usedShapeIds.has(baseId) ? `${baseId}-${seq + 1}` : baseId;
    usedShapeIds.add(shapeId);

    const shapeKind: ShapeKind = matchedInfo?.kind ?? "shape";
    const rawName = matchedInfo?.name?.trim() ?? "";
    const shapeName = rawName || `Shape ${seq + 1}`;

    // @meshesha/pptxjs 为 .pptx-shape 设置了 display:contents，自身无布局盒（getClientRects 为空），
    // 必须将 data-shape-id 与无障碍角色挂载到其内部具备真实绝对定位尺寸的主盒节点上
    wrapper.removeAttribute("data-shape-id");
    wrapper.setAttribute("data-shape-wrap-id", shapeId);

    const boxEl =
      wrapper.querySelector<HTMLElement>(":scope > div.block, :scope > table") ??
      (wrapper.firstElementChild instanceof HTMLElement
        ? wrapper.firstElementChild
        : null);
    if (!boxEl) continue;

    for (const child of Array.from(wrapper.children)) {
      if (child !== boxEl && child.tagName.toLowerCase() === "svg") {
        child.setAttribute("aria-hidden", "true");
      }
    }

    const bounds = matchedInfo?.bounds;
    if (bounds) {
      if (!boxEl.style.left) {
        boxEl.style.left = `${bounds.x}px`;
      }
      if (!boxEl.style.top) {
        boxEl.style.top = `${bounds.y}px`;
      }
      if (!boxEl.style.width || Number.parseFloat(boxEl.style.width) <= 0) {
        boxEl.style.width = `${Math.max(4, bounds.width)}px`;
      }
      if (!boxEl.style.height || Number.parseFloat(boxEl.style.height) <= 0) {
        boxEl.style.height = `${Math.max(4, bounds.height)}px`;
      }
    }

    boxEl.setAttribute("data-shape-id", shapeId);
    boxEl.setAttribute("data-shape-name", shapeName);
    boxEl.setAttribute("data-shape-kind", shapeKind);
    boxEl.setAttribute("data-shape-seq", String(seq));

    const plainText = normalizeInlineText(
      matchedInfo?.text || boxEl.textContent || ""
    );
    if (!firstNonEmptyText && plainText) {
      firstNonEmptyText = plainText;
    }

    const phType = matchedInfo?.placeholder?.type;
    if (
      !resolvedTitle &&
      plainText &&
      (phType === "title" || phType === "ctrTitle")
    ) {
      resolvedTitle = plainText;
    }

    const tagUpper = boxEl.tagName.toUpperCase();
    if (tagUpper === "TABLE") {
      boxEl.setAttribute("aria-label", shapeName);
    } else if (shapeKind === "picture") {
      boxEl.setAttribute("role", "group");
      boxEl.setAttribute("aria-label", shapeName);
      const altText = imageAltMap.get(rawId) || shapeName;
      for (const img of Array.from(boxEl.querySelectorAll("img"))) {
        if (!img.getAttribute("alt")) {
          img.setAttribute("alt", altText);
        }
      }
    } else {
      boxEl.setAttribute("role", "group");
      boxEl.setAttribute("aria-label", shapeName);
      if (phType === "title" || phType === "ctrTitle" || phType === "subTitle") {
        const firstPara = boxEl.querySelector<HTMLElement>(".slide-prgrph");
        if (firstPara && normalizeInlineText(firstPara.textContent ?? "")) {
          firstPara.setAttribute("role", "heading");
          firstPara.setAttribute(
            "aria-level",
            phType === "subTitle" ? "2" : "1"
          );
        }
      }
    }

    summaries.push({
      shapeId,
      shapeName,
      kind: shapeKind,
      text: plainText,
    });
  }

  const finalTitle = (resolvedTitle || firstNonEmptyText).slice(0, 42);
  return { shapes: summaries, title: finalTitle };
}

function buildThumbnailSlideClone(
  stageSlideEl: HTMLElement,
  slideNumber: number
): HTMLElement {
  const clone = stageSlideEl.cloneNode(true) as HTMLElement;
  clone.setAttribute("aria-hidden", "true");
  clone.removeAttribute("id");

  // 命名空间化缩略图克隆节点内的 SVG <defs> id（如渐变/图案填充），避免与主舞台同页 DOM id 冲突
  const idRewriteMap = new Map<string, string>();
  for (const el of Array.from(clone.querySelectorAll("[id]"))) {
    const oldId = el.getAttribute("id");
    if (!oldId) continue;
    if (el.closest("svg")) {
      const nextId = `crabui-thumb-s${slideNumber}-${oldId}`;
      idRewriteMap.set(oldId, nextId);
      el.setAttribute("id", nextId);
    } else {
      el.removeAttribute("id");
    }
  }

  if (idRewriteMap.size > 0) {
    for (const svgNode of Array.from(clone.querySelectorAll("svg *"))) {
      for (const attr of Array.from(svgNode.attributes)) {
        let updated = attr.value;
        for (const [oldId, nextId] of idRewriteMap) {
          if (updated.includes(oldId)) {
            updated = updated
              .replaceAll(`url(#${oldId})`, `url(#${nextId})`)
              .replaceAll(`#${oldId}`, `#${nextId}`);
          }
        }
        if (updated !== attr.value) {
          svgNode.setAttribute(attr.name, updated);
        }
      }
    }
  }

  for (const el of Array.from(
    clone.querySelectorAll(
      "[role], [aria-label], [aria-level], [data-shape-id], [data-shape-wrap-id], [data-vibe-selected]"
    )
  )) {
    el.removeAttribute("role");
    el.removeAttribute("aria-label");
    el.removeAttribute("aria-level");
    el.removeAttribute("data-shape-id");
    el.removeAttribute("data-shape-wrap-id");
    el.removeAttribute("data-vibe-selected");
  }

  return clone;
}

export async function renderPptxFromBase64(
  base64Content: string,
  targetPath?: string | null
): Promise<RenderedPptxDeck> {
  const lowerPath = (targetPath ?? "").trim().toLowerCase();
  if (lowerPath.endsWith(".ppt")) {
    throw new SlidesFormatError(
      "legacy_ppt",
      "Legacy binary .ppt format is not supported"
    );
  }
  if (lowerPath.endsWith(".key")) {
    throw new SlidesFormatError(
      "keynote_unsupported",
      "Apple Keynote .key format is not supported"
    );
  }

  let bytes: Uint8Array;
  try {
    bytes = decodeBase64ToBytes(base64Content);
  } catch {
    throw new SlidesFormatError("invalid_pptx", "Invalid base64 payload");
  }

  if (bytes.byteLength === 0) {
    throw new SlidesFormatError("invalid_pptx", "Empty .pptx file");
  }
  if (hasOle2CompoundMagic(bytes)) {
    throw new SlidesFormatError(
      "legacy_ppt",
      "Legacy binary .ppt format is not supported"
    );
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new SlidesFormatError("invalid_pptx", "Corrupted .pptx archive");
  }

  if (!zip.file("ppt/presentation.xml")) {
    if (zip.file("Index/Document.iwa") || zip.file("index.apxl")) {
      throw new SlidesFormatError(
        "keynote_unsupported",
        "Apple Keynote .key format is not supported"
      );
    }
    throw new SlidesFormatError(
      "invalid_pptx",
      "Missing ppt/presentation.xml in .pptx archive"
    );
  }

  let pkg: PptxPackage;
  let doc: PresentationDocument;
  try {
    pkg = PptxPackage.fromBytes(bytes);
    doc = new PresentationDocument(pkg);
  } catch (err) {
    throw new SlidesFormatError(
      "invalid_pptx",
      err instanceof Error ? err.message : "Failed to open .pptx package"
    );
  }

  let rendered;
  try {
    rendered = renderPresentation(pkg, {
      externalMedia: false,
      idPrefix: "crabui-pptx",
    });
  } catch (err) {
    throw new SlidesFormatError(
      "invalid_pptx",
      err instanceof Error ? err.message : "Failed to render .pptx presentation"
    );
  }

  if (!rendered.slides || rendered.slides.length === 0) {
    throw new SlidesFormatError(
      "invalid_pptx",
      "Presentation contains no slides"
    );
  }

  const widthPx = Math.max(1, rendered.width || 960);
  const heightPx = Math.max(1, rendered.height || 540);
  const aspectRatioLabel = await readPresentationAspectLabel(
    zip,
    widthPx,
    heightPx
  );
  const styleCssText = sanitizeAndAdaptSlideCss(
    `${BASE_CSS}\n${rendered.css ?? ""}`
  );

  const slides: RenderedSlideEntry[] = [];

  for (let idx = 0; idx < rendered.slides.length; idx += 1) {
    const rawSlide = rendered.slides[idx];
    if (!rawSlide) continue;

    const template = document.createElement("template");
    template.innerHTML = rawSlide.html.trim();
    const slideEl =
      template.content.firstElementChild instanceof HTMLElement
        ? template.content.firstElementChild
        : document.createElement("div");

    scrubSlideDomAndApplyFontFallback(slideEl);

    let docShapes: ShapeInfo[] = [];
    try {
      docShapes = doc.getShapes(idx);
    } catch {
      docShapes = [];
    }

    const [zipNotes, imageAltMap] = await Promise.all([
      extractSpeakerNotesFromZip(zip, rawSlide.file, rawSlide.number),
      extractSlideImageAltMap(zip, rawSlide.file),
    ]);

    const { shapes, title } = annotateSlideShapes(
      slideEl,
      docShapes,
      imageAltMap
    );
    const thumbEl = buildThumbnailSlideClone(slideEl, rawSlide.number);
    const notes = zipNotes || (rawSlide.notes ?? "").trim();

    slides.push({
      slideNumber: rawSlide.number,
      slideFile: rawSlide.file,
      title,
      notes,
      stageEl: slideEl,
      thumbEl,
      shapes,
    });
  }

  return {
    widthPx,
    heightPx,
    aspectRatioLabel,
    styleCssText,
    slides,
  };
}
