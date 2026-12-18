import { renderAsync } from "docx-preview";
import DOMPurify from "dompurify";
import JSZip from "jszip";

export const DOCX_CLASS_PREFIX = "crabui-docx";

export type DocBlockType = "paragraph" | "table" | "image";

export interface DocOutlineItem {
  id: string;
  title: string;
  level: number;
  page: number;
  blockIndex: number;
}

export interface RenderedDocxDocument {
  styleCssText: string;
  wrapperEl: HTMLElement;
  pageElements: HTMLElement[];
  outline: DocOutlineItem[];
  blockCount: number;
  charCount: number;
}

export class DocxFormatError extends Error {
  readonly kind: "legacy_doc" | "invalid_docx";

  constructor(kind: "legacy_doc" | "invalid_docx", message: string) {
    super(message);
    this.name = "DocxFormatError";
    this.kind = kind;
  }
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

// 必须与 docx-preview 内部 escapeClassName 保持完全一致，否则段落渲染类名无法反查样式大纲级别
function escapeDocxPreviewClassName(styleId: string): string {
  return styleId
    .replace(/[ .]+/g, "-")
    .replace(/[&]+/g, "and")
    .toLowerCase();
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

function parseOutlineLvlFromPPr(pPr: Element | null): number | null {
  if (!pPr) return null;
  const outlineEl = findDirectChildByLocalName(pPr, "outlineLvl");
  if (!outlineEl) return null;
  const raw = getXmlAttrByLocalName(outlineEl, "val");
  if (raw === null) return null;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 5) {
    return parsed + 1;
  }
  return null;
}

function inferHeadingLevelFromName(label: string | null): number | null {
  if (!label) return null;
  const trimmed = label.trim();
  const match =
    /^(?:heading|标题|überschrift|titre)[_\-\s]*([1-6])$/i.exec(trimmed) ??
    /^h([1-6])$/i.exec(trimmed);
  if (!match) return null;
  const lvl = Number.parseInt(match[1] ?? "", 10);
  return lvl >= 1 && lvl <= 6 ? lvl : null;
}

async function extractOoxmlHeadingMetadata(zip: JSZip): Promise<{
  cssClassToLevel: Map<string, number>;
  directOutlineByText: Map<string, number[]>;
  imageAltTexts: string[];
}> {
  const cssClassToLevel = new Map<string, number>();
  for (let lvl = 1; lvl <= 6; lvl += 1) {
    cssClassToLevel.set(`${DOCX_CLASS_PREFIX}_heading${lvl}`, lvl);
    cssClassToLevel.set(`${DOCX_CLASS_PREFIX}_heading-${lvl}`, lvl);
    cssClassToLevel.set(`${DOCX_CLASS_PREFIX}_标题${lvl}`, lvl);
    cssClassToLevel.set(`${DOCX_CLASS_PREFIX}_标题-${lvl}`, lvl);
  }

  const styleIdToLevel = new Map<string, number>();
  const styleEntries = new Map<
    string,
    { directLevel: number | null; basedOn: string | null }
  >();

  const stylesFile = zip.file("word/styles.xml");
  if (stylesFile) {
    const stylesXml = await stylesFile.async("string");
    const doc = new DOMParser().parseFromString(stylesXml, "application/xml");
    const allNodes = doc.getElementsByTagName("*");
    for (let i = 0; i < allNodes.length; i += 1) {
      const node = allNodes[i];
      if (!node || node.localName !== "style") continue;
      const styleType = getXmlAttrByLocalName(node, "type");
      if (styleType && styleType !== "paragraph") continue;
      const styleId = getXmlAttrByLocalName(node, "styleId");
      if (!styleId) continue;

      const nameEl = findDirectChildByLocalName(node, "name");
      const styleName = nameEl ? getXmlAttrByLocalName(nameEl, "val") : null;
      const basedOnEl = findDirectChildByLocalName(node, "basedOn");
      const basedOn = basedOnEl
        ? getXmlAttrByLocalName(basedOnEl, "val")
        : null;
      const pPr = findDirectChildByLocalName(node, "pPr");

      const directLevel =
        parseOutlineLvlFromPPr(pPr) ??
        inferHeadingLevelFromName(styleName) ??
        inferHeadingLevelFromName(styleId);

      styleEntries.set(styleId, { directLevel, basedOn });
    }

    const resolveLevel = (id: string, depth = 0): number | null => {
      if (depth > 8) return null;
      if (styleIdToLevel.has(id)) return styleIdToLevel.get(id) ?? null;
      const entry = styleEntries.get(id);
      if (!entry) return inferHeadingLevelFromName(id);
      const resolved =
        entry.directLevel ??
        (entry.basedOn ? resolveLevel(entry.basedOn, depth + 1) : null);
      if (resolved !== null) {
        styleIdToLevel.set(id, resolved);
      }
      return resolved;
    };

    for (const styleId of styleEntries.keys()) {
      const lvl = resolveLevel(styleId);
      if (lvl !== null) {
        cssClassToLevel.set(
          `${DOCX_CLASS_PREFIX}_${escapeDocxPreviewClassName(styleId)}`,
          lvl
        );
      }
    }
  }

  const directOutlineByText = new Map<string, number[]>();
  const imageAltTexts: string[] = [];
  const docFile = zip.file("word/document.xml");
  if (docFile) {
    const docXml = await docFile.async("string");
    const xmlDoc = new DOMParser().parseFromString(docXml, "application/xml");
    const bodyNodes = xmlDoc.getElementsByTagName("*");
    let bodyEl: Element | null = null;
    for (let i = 0; i < bodyNodes.length; i += 1) {
      const node = bodyNodes[i];
      if (!bodyEl && node?.localName === "body") {
        bodyEl = node;
      }
      if (node?.localName === "drawing") {
        let alt = "";
        const drawingNodes = node.getElementsByTagName("*");
        for (let j = 0; j < drawingNodes.length; j += 1) {
          const dn = drawingNodes[j];
          if (dn?.localName === "docPr") {
            alt =
              (
                getXmlAttrByLocalName(dn, "descr") ??
                getXmlAttrByLocalName(dn, "title") ??
                ""
              ).trim();
            break;
          }
        }
        imageAltTexts.push(alt);
      }
    }
    if (bodyEl) {
      for (let i = 0; i < bodyEl.children.length; i += 1) {
        const child = bodyEl.children[i];
        if (!child || child.localName !== "p") continue;
        const pPr = findDirectChildByLocalName(child, "pPr");
        const directLevel = parseOutlineLvlFromPPr(pPr);
        if (directLevel === null) continue;
        const text = normalizeHeadingText(child.textContent ?? "");
        if (!text) continue;
        const bucket = directOutlineByText.get(text);
        if (bucket) {
          bucket.push(directLevel);
        } else {
          directOutlineByText.set(text, [directLevel]);
        }
      }
    }
  }

  return { cssClassToLevel, directOutlineByText, imageAltTexts };
}

function normalizeHeadingText(raw: string): string {
  return raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function sanitizeAndAdaptDocxCss(rawCss: string): string {
  const withoutImports = rawCss.replace(/@import\b[^;]*;?/gi, "");
  // 阻断任何非内嵌 data: 的 CSS url(...) 资源请求，确保零外网与零越界探测
  const withoutExternalUrls = withoutImports.replace(
    /url\(\s*(['"]?)(?!data:)[^)'"]*\1\s*\)/gi,
    "none"
  );
  return withoutExternalUrls.replace(
    /(@font-face\s*\{[^}]*\})|((?:font-family|--docx-(?:major|minor)HAnsi-font)\s*:\s*)([^;}]+)(?=[;}])/gi,
    (match, fontFaceBlock: string | undefined, prefix: string, value: string) => {
      if (fontFaceBlock) return fontFaceBlock;
      if (value.includes("--crabui-font-sans")) return match;
      return `${prefix}${value.trim()}, var(--crabui-font-sans)`;
    }
  );
}

function scrubRenderedDomAndApplyFontFallback(root: HTMLElement): void {
  const mediaEls = root.querySelectorAll("img, image");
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

  DOMPurify.sanitize(root, {
    IN_PLACE: true,
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    FORBID_TAGS: [
      "script",
      "iframe",
      "object",
      "embed",
      "form",
      "meta",
      "link",
      "base",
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

  const anchors = root.querySelectorAll<HTMLAnchorElement>("a");
  for (const anchor of Array.from(anchors)) {
    anchor.removeAttribute("target");
    anchor.setAttribute("rel", "noopener noreferrer");
    const rawHref = anchor.getAttribute("href")?.trim() ?? "";
    if (!rawHref) continue;
    if (rawHref.startsWith("#")) continue;
    try {
      const parsed = new URL(rawHref);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        anchor.removeAttribute("href");
      }
    } catch {
      anchor.removeAttribute("href");
    }
  }

  const allElements = root.querySelectorAll<HTMLElement>("*");
  for (const el of Array.from(allElements)) {
    const inlineFont = el.style?.fontFamily;
    if (inlineFont && !inlineFont.includes("--crabui-font-sans")) {
      el.style.fontFamily = `${inlineFont}, var(--crabui-font-sans)`;
    }
  }
}

export async function renderDocxFromBase64(
  base64Content: string
): Promise<RenderedDocxDocument> {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64ToBytes(base64Content);
  } catch {
    throw new DocxFormatError("invalid_docx", "Invalid base64 payload");
  }

  if (bytes.byteLength === 0) {
    throw new DocxFormatError("invalid_docx", "Empty .docx file");
  }
  if (hasOle2CompoundMagic(bytes)) {
    throw new DocxFormatError(
      "legacy_doc",
      "Legacy binary .doc format is not supported"
    );
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new DocxFormatError("invalid_docx", "Corrupted .docx archive");
  }

  if (!zip.file("word/document.xml")) {
    throw new DocxFormatError(
      "invalid_docx",
      "Missing word/document.xml in .docx archive"
    );
  }

  const { cssClassToLevel, directOutlineByText, imageAltTexts } =
    await extractOoxmlHeadingMetadata(zip);

  const stagingBody = document.createElement("div");
  const stagingStyle = document.createElement("div");

  try {
    await renderAsync(bytes.buffer, stagingBody, stagingStyle, {
      className: DOCX_CLASS_PREFIX,
      inWrapper: true,
      ignoreWidth: true,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      ignoreLastRenderedPageBreak: false,
      useBase64URL: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      renderChanges: false,
      renderComments: false,
      renderAltChunks: false,
    });
  } catch (err) {
    throw new DocxFormatError(
      "invalid_docx",
      err instanceof Error ? err.message : "Failed to render .docx"
    );
  }

  scrubRenderedDomAndApplyFontFallback(stagingBody);

  const rawCssChunks = Array.from(stagingStyle.querySelectorAll("style")).map(
    (s) => s.textContent ?? ""
  );
  const styleCssText = sanitizeAndAdaptDocxCss(rawCssChunks.join("\n"));

  const wrapperEl =
    stagingBody.querySelector<HTMLElement>(`.${DOCX_CLASS_PREFIX}-wrapper`) ??
    stagingBody;

  let pageElements = Array.from(
    wrapperEl.querySelectorAll<HTMLElement>(
      `:scope > section.${DOCX_CLASS_PREFIX}`
    )
  );
  if (pageElements.length === 0) {
    pageElements = [wrapperEl];
  }

  const outline: DocOutlineItem[] = [];
  let nextBlockIndex = 0;
  let charCount = 0;
  let imageAltCursor = 0;

  for (let pIdx = 0; pIdx < pageElements.length; pIdx += 1) {
    const pageEl = pageElements[pIdx];
    if (!pageEl) continue;
    const pageNum = pIdx + 1;
    pageEl.setAttribute("data-doc-page", String(pageNum));

    const articles = Array.from(
      pageEl.querySelectorAll<HTMLElement>(":scope > article")
    );
    const containers = articles.length > 0 ? articles : [pageEl];

    for (const container of containers) {
      for (const rawChild of Array.from(container.children)) {
        if (!(rawChild instanceof HTMLElement)) continue;
        const tag = rawChild.tagName.toUpperCase();
        if (tag === "HEADER" || tag === "FOOTER") continue;

        const normalizedText = normalizeHeadingText(rawChild.textContent ?? "");
        const hasMedia = Boolean(rawChild.querySelector("img, svg"));

        let blockType: DocBlockType | null = null;
        if (tag === "TABLE") {
          blockType = "table";
        } else if (
          tag === "P" ||
          tag === "DIV" ||
          /^H[1-6]$/.test(tag)
        ) {
          if (hasMedia && normalizedText.length === 0) {
            blockType = "image";
          } else if (normalizedText.length > 0 || hasMedia) {
            blockType = "paragraph";
          }
        }

        if (!blockType) continue;

        const blockIndex = nextBlockIndex;
        nextBlockIndex += 1;

        rawChild.setAttribute("data-doc-block-index", String(blockIndex));
        rawChild.setAttribute("data-doc-block-type", blockType);
        rawChild.setAttribute("data-doc-page-num", String(pageNum));

        charCount += normalizedText.replace(/\s+/g, "").length;

        if (blockType === "image" || hasMedia) {
          for (const img of Array.from(rawChild.querySelectorAll("img"))) {
            const extractedAlt = imageAltTexts[imageAltCursor] ?? "";
            imageAltCursor += 1;
            if (!img.getAttribute("alt")) {
              img.setAttribute("alt", extractedAlt);
            }
          }
        }

        if (blockType === "paragraph" && normalizedText.length > 0) {
          let headingLevel: number | null = null;
          const nativeH = /^H([1-6])$/.exec(tag);
          if (nativeH) {
            headingLevel = Number.parseInt(nativeH[1] ?? "1", 10);
          } else {
            for (const cls of Array.from(rawChild.classList)) {
              const mapped = cssClassToLevel.get(cls.toLowerCase());
              if (mapped !== undefined) {
                headingLevel = mapped;
                break;
              }
              const fallbackMatch = new RegExp(
                `^${DOCX_CLASS_PREFIX}_(?:heading|标题)-?([1-6])$`,
                "i"
              ).exec(cls);
              if (fallbackMatch) {
                headingLevel = Number.parseInt(fallbackMatch[1] ?? "1", 10);
                break;
              }
            }
            if (headingLevel === null) {
              const queued = directOutlineByText.get(normalizedText);
              if (queued && queued.length > 0) {
                headingLevel = queued.shift() ?? null;
              }
            }
          }

          if (headingLevel !== null && headingLevel >= 1 && headingLevel <= 6) {
            const headingId =
              rawChild.id || `crabui-doc-heading-${outline.length + 1}`;
            rawChild.id = headingId;
            if (!nativeH) {
              rawChild.setAttribute("role", "heading");
              rawChild.setAttribute("aria-level", String(headingLevel));
            }
            outline.push({
              id: headingId,
              title: normalizedText,
              level: headingLevel,
              page: pageNum,
              blockIndex,
            });
          }
        }
      }
    }
  }

  return {
    styleCssText,
    wrapperEl,
    pageElements,
    outline,
    blockCount: nextBlockIndex,
    charCount,
  };
}
