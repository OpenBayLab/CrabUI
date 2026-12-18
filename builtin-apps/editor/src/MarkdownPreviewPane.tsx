import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import MarkdownIt from "markdown-it";
import mermaid from "mermaid";
import { useTheme } from "@crabui/ui";
import type { EditorVibeSelectionPayload } from "./CodeMirrorPane";

interface HighlightOverlayRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

let mermaidDiagramSeq = 1;

function createMarkdownRenderer(): MarkdownIt {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    typographer: false,
  });

  md.core.ruler.push("crabui_source_lines", (state) => {
    for (const token of state.tokens) {
      if (token.map && token.nesting >= 0) {
        const startLine = token.map[0] + 1;
        const endLine = Math.max(startLine, token.map[1]);
        token.attrSet("data-line", String(startLine));
        token.attrSet("data-line-end", String(endLine));
      }
    }
  });

  const defaultFence =
    md.renderer.rules.fence ??
    ((tokens, idx, options, _env, self) =>
      self.renderToken(tokens, idx, options));

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const info = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    const startLine = token.map ? token.map[0] + 1 : 0;
    const endLine = token.map ? Math.max(startLine, token.map[1]) : 0;
    const lineAttr = token.map
      ? ` data-line="${startLine}" data-line-end="${endLine}"`
      : "";
    if (info === "mermaid") {
      const escaped = md.utils.escapeHtml(token.content);
      const encoded = encodeURIComponent(token.content);
      return `<div class="crabui-mermaid-slot"${lineAttr} data-mermaid-code="${encoded}"><pre class="crabui-mermaid-fallback">${escaped}</pre></div>`;
    }
    return defaultFence(tokens, idx, options, env, self);
  };

  return md;
}

const sharedMarkdownIt = createMarkdownRenderer();

function computeLineColFromCharIndex(
  text: string,
  charIdx: number
): { line: number; col: number } {
  const clamped = Math.max(0, Math.min(text.length, charIdx));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastNewline = i;
    }
  }
  return {
    line,
    col: clamped - lastNewline,
  };
}

function resolveMarkdownSourceSpan(
  container: HTMLElement,
  range: Range,
  rawContent: string,
  quote: string
): { lineStart: number; lineEnd: number; colStart: number; colEnd: number } {
  const lines = rawContent.split("\n");
  const totalLines = Math.max(1, lines.length);

  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>("[data-line]")
  ).filter((el) => {
    if (!range.intersectsNode(el)) return false;
    try {
      const sub = range.cloneRange();
      if (!el.contains(range.startContainer)) {
        sub.setStart(el, 0);
      }
      if (!el.contains(range.endContainer)) {
        sub.setEnd(el, el.childNodes.length);
      }
      return (
        sub.toString().length > 0 ||
        el.classList.contains("crabui-mermaid-slot")
      );
    } catch {
      return true;
    }
  });

  // 嵌套列表/引用中父块（如 ul）与子块（如 li/p）同时带 data-line，仅取最内层叶子块才能得到精确行段
  const leafBlocks = candidates.filter(
    (el) => !candidates.some((other) => other !== el && el.contains(other))
  );

  let blockStart = 1;
  let blockEnd = totalLines;
  if (leafBlocks.length > 0) {
    let minLine = totalLines;
    let maxLine = 1;
    for (const block of leafBlocks) {
      const s = Number(block.getAttribute("data-line") ?? "1");
      const e = Number(block.getAttribute("data-line-end") ?? String(s));
      if (Number.isFinite(s) && s >= 1) {
        minLine = Math.min(minLine, s);
      }
      if (Number.isFinite(e) && e >= 1) {
        maxLine = Math.max(maxLine, e);
      }
    }
    blockStart = Math.max(1, Math.min(totalLines, minLine));
    blockEnd = Math.max(blockStart, Math.min(totalLines, maxLine));
  } else {
    const startEl =
      range.startContainer instanceof HTMLElement
        ? range.startContainer.closest<HTMLElement>("[data-line]")
        : range.startContainer.parentElement?.closest<HTMLElement>(
            "[data-line]"
          );
    if (startEl) {
      const s = Number(startEl.getAttribute("data-line") ?? "1");
      const e = Number(startEl.getAttribute("data-line-end") ?? String(s));
      blockStart = Math.max(1, Math.min(totalLines, s));
      blockEnd = Math.max(blockStart, Math.min(totalLines, e));
    }
  }

  const normQuote = quote.replace(/\r\n/g, "\n").trim();
  const windowLines = lines.slice(blockStart - 1, blockEnd);
  const windowText = windowLines.join("\n");

  if (normQuote.length > 0) {
    const exactIdx = windowText.indexOf(normQuote);
    if (exactIdx >= 0) {
      const startPos = computeLineColFromCharIndex(windowText, exactIdx);
      const endPos = computeLineColFromCharIndex(
        windowText,
        exactIdx + normQuote.length
      );
      return {
        lineStart: blockStart + startPos.line - 1,
        lineEnd: blockStart + endPos.line - 1,
        colStart: startPos.col,
        colEnd: endPos.col,
      };
    }

    const quoteFragments = normQuote
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (quoteFragments.length > 0) {
      const firstFrag = quoteFragments[0];
      const lastFrag = quoteFragments[quoteFragments.length - 1];
      let refinedStart = blockStart;
      let refinedColStart = 1;
      for (let ln = blockStart; ln <= blockEnd; ln += 1) {
        const idx = (lines[ln - 1] ?? "").indexOf(firstFrag);
        if (idx >= 0) {
          refinedStart = ln;
          refinedColStart = idx + 1;
          break;
        }
      }
      let refinedEnd = Math.max(refinedStart, blockEnd);
      let refinedColEnd = (lines[refinedEnd - 1]?.length ?? 0) + 1;
      for (let ln = blockEnd; ln >= refinedStart; ln -= 1) {
        const idx = (lines[ln - 1] ?? "").lastIndexOf(lastFrag);
        if (idx >= 0) {
          refinedEnd = ln;
          refinedColEnd = idx + lastFrag.length + 1;
          break;
        }
      }
      return {
        lineStart: refinedStart,
        lineEnd: refinedEnd,
        colStart: refinedColStart,
        colEnd: refinedColEnd,
      };
    }
  }

  return {
    lineStart: blockStart,
    lineEnd: blockEnd,
    colStart: 1,
    colEnd: (lines[blockEnd - 1]?.length ?? 0) + 1,
  };
}

export function MarkdownPreviewPane({
  content,
  isMarkdown,
  themeMode,
  ariaLabel,
  vibeMode = false,
  clearSeq = 0,
  onVibeSelect,
  onVibeEmptyClick,
}: {
  content: string;
  isMarkdown: boolean;
  themeMode: "light" | "dark";
  ariaLabel: string;
  vibeMode?: boolean;
  clearSeq?: number;
  onVibeSelect?: (payload: EditorVibeSelectionPayload) => void;
  onVibeEmptyClick?: () => void;
}) {
  const theme = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const pointerDownInPaneRef = useRef(false);
  const [highlightRects, setHighlightRects] = useState<HighlightOverlayRect[]>(
    []
  );
  const hasHighlightRef = useRef(false);
  hasHighlightRef.current = highlightRects.length > 0;

  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const contentRef = useRef(content);
  contentRef.current = content;
  const isMarkdownRef = useRef(isMarkdown);
  isMarkdownRef.current = isMarkdown;
  const onVibeSelectRef = useRef(onVibeSelect);
  onVibeSelectRef.current = onVibeSelect;
  const onVibeEmptyClickRef = useRef(onVibeEmptyClick);
  onVibeEmptyClickRef.current = onVibeEmptyClick;

  const sanitizedHtml = useMemo(() => {
    if (!isMarkdown) return "";
    const raw = sharedMarkdownIt.render(content);
    return DOMPurify.sanitize(raw, {
      ADD_ATTR: ["data-line", "data-line-end", "data-mermaid-code"],
    });
  }, [content, isMarkdown]);

  useEffect(() => {
    setHighlightRects([]);
    if (!vibeMode || clearSeq > 0) {
      window.getSelection()?.removeAllRanges();
    }
  }, [clearSeq, content, isMarkdown, vibeMode]);

  const evaluateVibeSelection = useCallback(() => {
    if (!vibeModeRef.current) return;
    const container = containerRef.current;
    if (!container) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (hasHighlightRef.current) {
        setHighlightRects([]);
        onVibeEmptyClickRef.current?.();
      }
      return;
    }

    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) {
      return;
    }

    const quote = sel.toString();
    if (quote.trim().length === 0) {
      if (hasHighlightRef.current) {
        setHighlightRects([]);
        onVibeEmptyClickRef.current?.();
      }
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const clientRects = Array.from(range.getClientRects()).filter(
      (r) => r.width > 0.5 && r.height > 0.5
    );
    const bounding = range.getBoundingClientRect();
    const anchorRect =
      bounding.width > 0.5 || bounding.height > 0.5
        ? {
            x: bounding.left,
            y: bounding.top,
            width: Math.max(12, bounding.width),
            height: Math.max(16, bounding.height),
          }
        : {
            x: containerRect.left + 24,
            y: containerRect.top + 24,
            width: Math.max(24, containerRect.width * 0.4),
            height: 22,
          };

    const overlays = (clientRects.length > 0 ? clientRects : [bounding])
      .filter((r) => r.width > 0.5 && r.height > 0.5)
      .map((r) => ({
        left: r.left - containerRect.left + container.scrollLeft,
        top: r.top - containerRect.top + container.scrollTop,
        width: r.width,
        height: r.height,
      }));
    setHighlightRects(overlays);

    const rawText = contentRef.current;
    let span: {
      lineStart: number;
      lineEnd: number;
      colStart: number;
      colEnd: number;
    };
    if (!isMarkdownRef.current && preRef.current) {
      try {
        const preRange = document.createRange();
        preRange.setStart(preRef.current, 0);
        preRange.setEnd(range.startContainer, range.startOffset);
        const startIdx = preRange.toString().length;
        const endIdx = Math.max(startIdx, startIdx + quote.length - 1);
        const startPos = computeLineColFromCharIndex(rawText, startIdx);
        const endPos = computeLineColFromCharIndex(rawText, endIdx);
        span = {
          lineStart: startPos.line,
          lineEnd: Math.max(startPos.line, endPos.line),
          colStart: startPos.col,
          colEnd: endPos.col + 1,
        };
      } catch {
        span = resolveMarkdownSourceSpan(container, range, rawText, quote);
      }
    } else {
      span = resolveMarkdownSourceSpan(container, range, rawText, quote);
    }

    onVibeSelectRef.current?.({
      ...span,
      quote,
      anchorRect,
    });
  }, []);

  useEffect(() => {
    const onWindowMouseUp = () => {
      if (!pointerDownInPaneRef.current) return;
      pointerDownInPaneRef.current = false;
      requestAnimationFrame(() => {
        evaluateVibeSelection();
      });
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", onWindowMouseUp);
    };
  }, [evaluateVibeSelection]);

  useEffect(() => {
    if (!isMarkdown) return;
    const container = containerRef.current;
    if (!container) return;

    const slots = Array.from(
      container.querySelectorAll<HTMLElement>(".crabui-mermaid-slot")
    );
    if (slots.length === 0) return;

    let cancelled = false;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: themeMode === "dark" ? "dark" : "default",
    });

    void (async () => {
      for (const slot of slots) {
        if (cancelled) return;
        const encoded = slot.getAttribute("data-mermaid-code") ?? "";
        const source = decodeURIComponent(encoded).trim();
        if (!source) continue;
        const renderId = `crabui-mmd-${mermaidDiagramSeq++}`;
        try {
          const { svg } = await mermaid.render(renderId, source);
          if (!cancelled) {
            slot.innerHTML = DOMPurify.sanitize(svg, {
              USE_PROFILES: { svg: true, svgFilters: true },
            });
          }
        } catch {
          const stray = document.getElementById(`d${renderId}`);
          stray?.remove();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isMarkdown, sanitizedHtml, themeMode]);

  const handleLinkClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest("a");
    if (anchor) {
      e.preventDefault();
    }
  };

  const highlightLayer = highlightRects.map((rect, idx) => (
    <div
      key={idx}
      data-vibe-highlight="true"
      aria-hidden="true"
      style={{
        position: "absolute",
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        background:
          themeMode === "dark"
            ? "rgba(255, 107, 79, 0.28)"
            : "rgba(255, 77, 45, 0.20)",
        borderBottom: `1.5px solid ${theme.accentCoral}`,
        borderRadius: 3,
        pointerEvents: "none",
      }}
    />
  ));

  if (!isMarkdown) {
    return (
      <div
        ref={containerRef}
        role="region"
        aria-label={ariaLabel}
        onMouseDown={() => {
          pointerDownInPaneRef.current = true;
        }}
        style={{
          position: "relative",
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          padding: "16px 20px",
          overflowY: "auto",
          userSelect: "text",
        }}
      >
        <pre
          ref={preRef}
          style={{
            margin: 0,
            padding: "14px 16px",
            borderRadius: 12,
            background: theme.inputWell.fill,
            border: `1px solid ${theme.divider}`,
            color: theme.textPrimary,
            fontFamily: "var(--crabui-font-mono)",
            fontSize: 12.4,
            lineHeight: 1.68,
            whiteSpace: "pre-wrap",
            overflowWrap: "break-word",
          }}
        >
          {content}
        </pre>
        {highlightLayer}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={ariaLabel}
      onMouseDown={() => {
        pointerDownInPaneRef.current = true;
      }}
      onClick={handleLinkClick}
      style={{
        position: "relative",
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        padding: "18px 24px 24px",
        overflowY: "auto",
        color: theme.textPrimary,
        fontSize: 13.5,
        lineHeight: 1.72,
        userSelect: "text",
      }}
    >
      <style>{`
        .crabui-md-body h1, .crabui-md-body h2, .crabui-md-body h3, .crabui-md-body h4 {
          color: ${theme.textPrimary};
          font-weight: 780;
          line-height: 1.35;
          margin: 1.1em 0 0.45em;
        }
        .crabui-md-body h1:first-child, .crabui-md-body h2:first-child {
          margin-top: 0;
        }
        .crabui-md-body h1 { font-size: 1.45em; }
        .crabui-md-body h2 { font-size: 1.22em; }
        .crabui-md-body h3 { font-size: 1.08em; }
        .crabui-md-body p, .crabui-md-body ul, .crabui-md-body ol, .crabui-md-body blockquote {
          margin: 0.55em 0;
          color: ${theme.textSecondary};
        }
        .crabui-md-body strong {
          color: ${theme.textPrimary};
          font-weight: 740;
        }
        .crabui-md-body a {
          color: ${theme.accentCoral};
          text-decoration: underline;
        }
        .crabui-md-body code {
          font-family: var(--crabui-font-mono);
          font-size: 0.9em;
          padding: 2px 6px;
          border-radius: 5px;
          background: ${theme.inputWell.fill};
          color: ${theme.accentCoral};
        }
        .crabui-md-body pre {
          margin: 0.75em 0;
          padding: 12px 14px;
          border-radius: 11px;
          background: ${theme.inputWell.fill};
          border: 1px solid ${theme.divider};
          overflow-x: auto;
        }
        .crabui-md-body pre code {
          padding: 0;
          background: transparent;
          color: ${theme.textPrimary};
        }
        .crabui-md-body blockquote {
          padding: 4px 14px;
          border-left: 3px solid ${theme.accentCoral};
          background: ${theme.inputWell.fill};
          border-radius: 0 8px 8px 0;
        }
        .crabui-md-body table {
          border-collapse: collapse;
          width: 100%;
          margin: 0.8em 0;
          font-size: 12.6px;
        }
        .crabui-md-body th, .crabui-md-body td {
          border: 1px solid ${theme.divider};
          padding: 7px 10px;
          text-align: left;
        }
        .crabui-md-body th {
          background: ${theme.inputWell.fill};
          color: ${theme.textPrimary};
          font-weight: 740;
        }
        .crabui-mermaid-slot {
          margin: 0.85em 0;
          padding: 12px;
          border-radius: 12px;
          background: ${theme.inputWell.fill};
          border: 1px solid ${theme.divider};
          overflow-x: auto;
        }
      `}</style>
      <div
        className="crabui-md-body"
        dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
      />
      {highlightLayer}
    </div>
  );
}
