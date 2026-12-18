import { useEffect, useRef } from "react";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { yaml } from "@codemirror/lang-yaml";
import {
  bracketMatching,
  defaultHighlightStyle,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  Compartment,
  EditorState,
  StateEffect,
  StateField,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  type DecorationSet,
} from "@codemirror/view";
import { useTheme } from "@crabui/ui";

export interface EditorVibeSelectionPayload {
  lineStart: number;
  lineEnd: number;
  colStart: number;
  colEnd: number;
  quote: string;
  anchorRect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

const setVibeHighlightEffect = StateEffect.define<{
  from: number;
  to: number;
} | null>();

const vibeHighlightMark = Decoration.mark({
  class: "cm-vibe-selection-mark",
  attributes: { "data-vibe-highlight": "true" },
});

// 焦点切往壳层 VibeCommentWindow 输入框后原生选区会失焦淡化，需用独立 Decoration 保持选区高亮直至收到清除信号
const vibeHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setVibeHighlightEffect)) {
        if (
          effect.value &&
          effect.value.to > effect.value.from &&
          effect.value.to <= tr.state.doc.length
        ) {
          next = Decoration.set([
            vibeHighlightMark.range(effect.value.from, effect.value.to),
          ]);
        } else {
          next = Decoration.none;
        }
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function resolveLanguageExtension(ext: string): Extension {
  switch (ext) {
    case "md":
    case "markdown":
      return markdown();
    case "js":
    case "jsx":
      return javascript({ jsx: ext === "jsx", typescript: false });
    case "ts":
    case "tsx":
      return javascript({ jsx: ext === "tsx", typescript: true });
    case "json":
      return json();
    case "yaml":
    case "yml":
      return yaml();
    case "py":
      return python();
    case "css":
      return css();
    case "html":
    case "htm":
      return html();
    default:
      return [];
  }
}

function buildThemeExtension(params: {
  isDark: boolean;
  textPrimary: string;
  textMuted: string;
  divider: string;
  accent: string;
  gutterBg: string;
}): Extension {
  return EditorView.theme(
    {
      "&": {
        height: "100%",
        fontSize: "12.8px",
        color: params.textPrimary,
        backgroundColor: "transparent",
      },
      ".cm-scroller": {
        overflow: "auto",
        fontFamily: "var(--crabui-font-mono)",
        lineHeight: "1.68",
      },
      ".cm-content": {
        padding: "12px 14px",
        caretColor: params.accent,
      },
      ".cm-gutters": {
        backgroundColor: params.gutterBg,
        color: params.textMuted,
        borderRight: `1px solid ${params.divider}`,
        fontFamily: "var(--crabui-font-mono)",
        fontSize: "11.5px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: params.textPrimary,
        fontWeight: "700",
      },
      "&.cm-focused": {
        outline: "none",
      },
      "&.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: params.isDark
          ? "rgba(255, 107, 79, 0.26)"
          : "rgba(255, 77, 45, 0.18)",
      },
      ".cm-vibe-selection-mark": {
        backgroundColor: params.isDark
          ? "rgba(255, 107, 79, 0.30)"
          : "rgba(255, 77, 45, 0.22)",
        borderBottom: `1.5px solid ${params.accent}`,
        borderRadius: "2px",
      },
    },
    { dark: params.isDark }
  );
}

export function CodeMirrorPane({
  value,
  fileExt,
  wordWrap,
  ariaLabel,
  vibeMode = false,
  clearSeq = 0,
  onChange,
  onSaveShortcut,
  onVibeSelect,
  onVibeEmptyClick,
}: {
  value: string;
  fileExt: string;
  wordWrap: boolean;
  ariaLabel: string;
  vibeMode?: boolean;
  clearSeq?: number;
  onChange: (nextValue: string) => void;
  onSaveShortcut: () => void;
  onVibeSelect?: (payload: EditorVibeSelectionPayload) => void;
  onVibeEmptyClick?: () => void;
}) {
  const theme = useTheme();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartmentRef = useRef(new Compartment());
  const wrapCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const a11yCompartmentRef = useRef(new Compartment());
  const applyingExternalRef = useRef(false);
  const pointerDownInPaneRef = useRef(false);
  const hasVibeHighlightRef = useRef(false);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSaveShortcut);
  onSaveRef.current = onSaveShortcut;
  const vibeModeRef = useRef(vibeMode);
  vibeModeRef.current = vibeMode;
  const onVibeSelectRef = useRef(onVibeSelect);
  onVibeSelectRef.current = onVibeSelect;
  const onVibeEmptyClickRef = useRef(onVibeEmptyClick);
  onVibeEmptyClickRef.current = onVibeEmptyClick;

  const evaluateVibeSelection = () => {
    const view = viewRef.current;
    if (!view || !vibeModeRef.current) return;
    const sel = view.state.selection.main;
    if (!sel.empty) {
      const quote = view.state.doc.sliceString(sel.from, sel.to);
      if (quote.trim().length === 0) return;

      const startLine = view.state.doc.lineAt(sel.from);
      const rawEndLine = view.state.doc.lineAt(sel.to);
      const effectiveEndPos =
        sel.to === rawEndLine.from && sel.to > sel.from ? sel.to - 1 : sel.to;
      const endLine = view.state.doc.lineAt(effectiveEndPos);

      const lineStart = startLine.number;
      const colStart = sel.from - startLine.from + 1;
      const lineEnd = endLine.number;
      const colEnd = effectiveEndPos - endLine.from + 1;

      const cStart = view.coordsAtPos(sel.from);
      const cEnd = view.coordsAtPos(Math.max(sel.from, effectiveEndPos));
      const fallbackRect =
        hostRef.current?.getBoundingClientRect() ??
        view.dom.getBoundingClientRect();

      let anchorRect = {
        x: fallbackRect.left + 24,
        y: fallbackRect.top + 24,
        width: Math.max(24, fallbackRect.width * 0.4),
        height: 22,
      };
      if (cStart && cEnd) {
        const top = Math.min(cStart.top, cEnd.top);
        const bottom = Math.max(cStart.bottom, cEnd.bottom, top + 18);
        if (lineStart === lineEnd) {
          const left = Math.min(cStart.left, cEnd.left);
          const right = Math.max(cStart.right, cEnd.right, left + 12);
          anchorRect = {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
          };
        } else {
          const contentRect = view.contentDOM.getBoundingClientRect();
          const left = contentRect.left + 14;
          const right = Math.max(left + 40, contentRect.right - 14);
          anchorRect = {
            x: left,
            y: top,
            width: right - left,
            height: bottom - top,
          };
        }
      }

      hasVibeHighlightRef.current = true;
      view.dispatch({
        effects: setVibeHighlightEffect.of({ from: sel.from, to: sel.to }),
      });
      onVibeSelectRef.current?.({
        lineStart,
        lineEnd,
        colStart,
        colEnd,
        quote,
        anchorRect,
      });
      return;
    }

    if (hasVibeHighlightRef.current) {
      hasVibeHighlightRef.current = false;
      view.dispatch({
        effects: setVibeHighlightEffect.of(null),
      });
      onVibeEmptyClickRef.current?.();
    }
  };

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const initialState = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        bracketMatching(),
        vibeHighlightField,
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        keymap.of([
          {
            key: "Mod-s",
            run: () => {
              onSaveRef.current();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        langCompartmentRef.current.of(resolveLanguageExtension(fileExt)),
        wrapCompartmentRef.current.of(wordWrap ? EditorView.lineWrapping : []),
        a11yCompartmentRef.current.of(
          EditorView.contentAttributes.of({
            "aria-label": ariaLabel,
            "aria-multiline": "true",
          })
        ),
        themeCompartmentRef.current.of(
          buildThemeExtension({
            isDark: !theme.isDarkText,
            textPrimary: theme.textPrimary,
            textMuted: theme.textMuted,
            divider: theme.divider,
            accent: theme.accentCoral,
            gutterBg: theme.inputWell.fill,
          })
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingExternalRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state: initialState,
      parent: container,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // EditorView 仅在挂载期初始化一次，后续文档内容、语言、换行与主题通过 Compartment/Transaction 增量同步以保留光标与撤销栈
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    if (currentText === value) return;
    applyingExternalRef.current = true;
    try {
      view.dispatch({
        changes: {
          from: 0,
          to: currentText.length,
          insert: value,
        },
      });
    } finally {
      applyingExternalRef.current = false;
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: langCompartmentRef.current.reconfigure(
        resolveLanguageExtension(fileExt)
      ),
    });
  }, [fileExt]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartmentRef.current.reconfigure(
        wordWrap ? EditorView.lineWrapping : []
      ),
    });
  }, [wordWrap]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: a11yCompartmentRef.current.reconfigure(
        EditorView.contentAttributes.of({
          "aria-label": ariaLabel,
          "aria-multiline": "true",
        })
      ),
    });
  }, [ariaLabel]);

  const evaluateVibeSelectionRef = useRef(evaluateVibeSelection);
  evaluateVibeSelectionRef.current = evaluateVibeSelection;

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        buildThemeExtension({
          isDark: !theme.isDarkText,
          textPrimary: theme.textPrimary,
          textMuted: theme.textMuted,
          divider: theme.divider,
          accent: theme.accentCoral,
          gutterBg: theme.inputWell.fill,
        })
      ),
    });
  }, [theme]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (!vibeMode || clearSeq > 0) {
      hasVibeHighlightRef.current = false;
      const sel = view.state.selection.main;
      view.dispatch({
        effects: setVibeHighlightEffect.of(null),
        ...(sel.empty ? {} : { selection: { anchor: sel.head } }),
      });
    }
  }, [clearSeq, vibeMode]);

  useEffect(() => {
    const onWindowMouseUp = () => {
      if (!pointerDownInPaneRef.current) return;
      pointerDownInPaneRef.current = false;
      requestAnimationFrame(() => {
        evaluateVibeSelectionRef.current();
      });
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => {
      window.removeEventListener("mouseup", onWindowMouseUp);
    };
  }, []);

  return (
    <div
      ref={hostRef}
      onMouseDown={() => {
        pointerDownInPaneRef.current = true;
      }}
      onKeyUp={(e) => {
        if (
          vibeMode &&
          (e.key === "Shift" ||
            e.key.startsWith("Arrow") ||
            e.key === "Home" ||
            e.key === "End")
        ) {
          evaluateVibeSelectionRef.current();
        }
      }}
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        minWidth: 0,
        minHeight: 0,
        overflow: "hidden",
      }}
    />
  );
}
