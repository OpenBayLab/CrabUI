import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowsClockwise,
  Check,
  Code,
  Columns,
  Eye,
  FloppyDisk,
  ShieldWarning,
  WarningCircle,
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
} from "@crabui/sdk";
import {
  ArtifactFrame,
  ArtifactStatusBar,
  ArtifactToolbar,
  ArtifactWelcomeView,
  Button,
  SegmentedTabs,
  SurfaceBox,
  Switch,
  THEME_MAP,
  ThemeContext,
  ToolbarDivider,
  type ArtifactWelcomeRecord,
} from "@crabui/ui";
import {
  CodeMirrorPane,
  type EditorVibeSelectionPayload,
} from "./CodeMirrorPane";
import { MarkdownPreviewPane } from "./MarkdownPreviewPane";

type EditorViewTab = "raw" | "split" | "preview";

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

function extractExtension(filePath: string): string {
  const base = filePath.split("/").pop() ?? filePath;
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function formatLanguageLabel(ext: string): string {
  switch (ext) {
    case "md":
    case "markdown":
      return "Markdown";
    case "ts":
    case "tsx":
      return "TypeScript";
    case "js":
    case "jsx":
      return "JavaScript";
    case "json":
      return "JSON";
    case "yaml":
    case "yml":
      return "YAML";
    case "py":
      return "Python";
    case "css":
      return "CSS";
    case "html":
    case "htm":
      return "HTML";
    case "toml":
      return "TOML";
    case "sh":
      return "Shell";
    default:
      return "Plain Text";
  }
}

function isPermissionDeniedError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      (err as Partial<InvokeError>).code === "PermissionDenied"
  );
}

export function EditorApp() {
  const initialCtx = useMemo(() => getLaunchContext(), []);
  const [env, setEnv] = useState<CrabSystemEnv>(initialCtx.env);
  const [activePath, setActivePath] = useState<string | null>(
    initialCtx.target?.path ?? null
  );
  const [recentRecords, setRecentRecords] = useState<ArtifactWelcomeRecord[]>(
    []
  );

  const [viewTab, setViewTab] = useState<EditorViewTab>("preview");
  const [wordWrap, setWordWrap] = useState(true);
  const [savedContent, setSavedContent] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [loading, setLoading] = useState(Boolean(initialCtx.target?.path));
  const [permissionBlocked, setPermissionBlocked] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [externalConflict, setExternalConflict] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [vibeMode, setVibeMode] = useState<boolean>(
    Boolean(initialCtx.vibe_mode)
  );
  const [rawClearSeq, setRawClearSeq] = useState(0);
  const [previewClearSeq, setPreviewClearSeq] = useState(0);
  const [activeVibeSelection, setActiveVibeSelection] = useState<{
    lineStart: number;
    lineEnd: number;
    source: "raw" | "preview";
  } | null>(null);

  const theme = THEME_MAP[env.theme];
  const isEn = env.locale === "en-US";
  const t = useCallback(
    (zh: string, en: string) => (isEn ? en : zh),
    [isEn]
  );

  const latestKnownMtimeRef = useRef<number>(0);
  const savingInFlightRef = useRef<boolean>(false);
  const draftContentRef = useRef<string>(draftContent);
  draftContentRef.current = draftContent;
  const savedContentRef = useRef<string>(savedContent);
  savedContentRef.current = savedContent;
  const closeGuardSentRef = useRef<boolean>(false);
  const saveFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const loadSeqRef = useRef(0);
  const activeVibeSelectionRef = useRef(activeVibeSelection);
  activeVibeSelectionRef.current = activeVibeSelection;

  const isDirty = activePath !== null && draftContent !== savedContent;

  useEffect(() => {
    const offEnv = onSystemEnvChange((nextEnv) => {
      setEnv(nextEnv);
    });
    const offVibe = onVibeModeChange((enabled) => {
      setVibeMode(enabled);
      if (!enabled) {
        setActiveVibeSelection(null);
        setRawClearSeq((s) => s + 1);
        setPreviewClearSeq((s) => s + 1);
      }
    });
    const offClear = onVibeSelectionClear(() => {
      setActiveVibeSelection(null);
      setRawClearSeq((s) => s + 1);
      setPreviewClearSeq((s) => s + 1);
    });
    return () => {
      offEnv();
      offVibe();
      offClear();
      if (saveFeedbackTimerRef.current !== null) {
        clearTimeout(saveFeedbackTimerRef.current);
      }
    };
  }, []);

  const clearLocalVibeSelection = useCallback((notifyShell: boolean) => {
    const hadSelection = activeVibeSelectionRef.current !== null;
    activeVibeSelectionRef.current = null;
    setActiveVibeSelection(null);
    setRawClearSeq((s) => s + 1);
    setPreviewClearSeq((s) => s + 1);
    if (notifyShell && hadSelection) {
      void invoke("CloseVibeComment").catch(() => undefined);
    }
  }, []);

  const handleVibeSelect = useCallback(
    (source: "raw" | "preview", sel: EditorVibeSelectionPayload) => {
      if (source === "raw") {
        setPreviewClearSeq((s) => s + 1);
      } else {
        setRawClearSeq((s) => s + 1);
      }
      setActiveVibeSelection({
        lineStart: sel.lineStart,
        lineEnd: sel.lineEnd,
        source,
      });

      const compact = sel.quote.replace(/\s+/g, " ").trim();
      const excerpt =
        compact.length > 48 ? `${compact.slice(0, 48)}...` : compact;
      const lineLabel =
        sel.lineStart === sel.lineEnd
          ? `L${sel.lineStart}`
          : `L${sel.lineStart}-L${sel.lineEnd}`;
      const targetSummary = `${lineLabel} 「${excerpt}」`;

      void invoke("OpenVibeComment", {
        kind: "text",
        ...(activePath ? { source_path: activePath } : {}),
        target_summary: targetSummary,
        anchor_rect: sel.anchorRect,
        metadata: {
          line_start: sel.lineStart,
          line_end: sel.lineEnd,
          col_start: sel.colStart,
          col_end: sel.colEnd,
          quote: sel.quote,
        },
      }).catch(() => undefined);
    },
    [activePath]
  );

  const handleVibeEmptyClick = useCallback(() => {
    clearLocalVibeSelection(true);
  }, [clearLocalVibeSelection]);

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

  const loadTargetFile = useCallback(
    async (targetPath: string, preserveViewTab = false) => {
      const seq = ++loadSeqRef.current;
      clearLocalVibeSelection(true);
      setActivePath(targetPath);
      if (!preserveViewTab) {
        setViewTab("preview");
      }
      setLoading(true);
      setPermissionBlocked(false);
      setErrorMessage(null);
      setExternalConflict(false);

      try {
        const [statRes, readRes] = await Promise.all([
          invoke<StatPathResult>("StatPath", { path: targetPath }),
          invoke<ReadFileResult>("ReadFile", {
            path: targetPath,
            encoding: "utf8",
          }),
        ]);
        if (seq !== loadSeqRef.current) return;

        latestKnownMtimeRef.current = statRes.mtime_ms;
        setSavedContent(readRes.content);
        setDraftContent(readRes.content);
        setLoading(false);
        closeGuardSentRef.current = false;

        void invoke("SetAppWindowState", {
          title: statRes.name,
          target: { path: statRes.path },
          close_guard: false,
        }).catch(() => undefined);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoading(false);
        if (isPermissionDeniedError(err)) {
          setPermissionBlocked(true);
        } else {
          setErrorMessage(
            err instanceof Error ? err.message : String(err)
          );
        }
      }
    },
    [clearLocalVibeSelection]
  );

  useEffect(() => {
    if (initialCtx.target?.path) {
      void loadTargetFile(initialCtx.target.path, false);
    } else {
      void refreshRecentList();
    }
  }, [initialCtx.target?.path, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    const offOpen = onOpenTarget((target) => {
      if (target?.path) {
        void loadTargetFile(target.path, false);
      } else {
        clearLocalVibeSelection(true);
        setActivePath(null);
        closeGuardSentRef.current = false;
        void invoke("SetAppWindowState", { close_guard: false }).catch(
          () => undefined
        );
        void refreshRecentList();
      }
    });
    return offOpen;
  }, [clearLocalVibeSelection, loadTargetFile, refreshRecentList]);

  useEffect(() => {
    if (!activePath || loading || permissionBlocked || errorMessage) return;
    if (closeGuardSentRef.current === isDirty) return;
    closeGuardSentRef.current = isDirty;
    void invoke("SetAppWindowState", { close_guard: isDirty }).catch(
      () => undefined
    );
  }, [activePath, errorMessage, isDirty, loading, permissionBlocked]);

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
          if (cancelled) return;
          if (!res?.changed || savingInFlightRef.current) {
            continue;
          }
          const statNow = await invoke<StatPathResult>("StatPath", {
            path: watchedPath,
          });
          if (cancelled || savingInFlightRef.current) continue;
          if (
            latestKnownMtimeRef.current > 0 &&
            Math.abs(statNow.mtime_ms - latestKnownMtimeRef.current) <= 1
          ) {
            continue;
          }
          const diskRead = await invoke<ReadFileResult>("ReadFile", {
            path: watchedPath,
            encoding: "utf8",
          });
          if (cancelled || savingInFlightRef.current) continue;
          if (
            diskRead.content === savedContentRef.current &&
            diskRead.content === draftContentRef.current
          ) {
            latestKnownMtimeRef.current = statNow.mtime_ms;
            continue;
          }
          setExternalConflict(true);
        } catch {
          if (cancelled) return;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activePath, errorMessage, loading, permissionBlocked]);

  const handleSave = useCallback(
    async (forceOverwrite = false) => {
      if (!activePath || savingInFlightRef.current) return;
      savingInFlightRef.current = true;
      setSaving(true);

      try {
        if (!forceOverwrite && latestKnownMtimeRef.current > 0) {
          const statBefore = await invoke<StatPathResult>("StatPath", {
            path: activePath,
          });
          if (
            Math.abs(statBefore.mtime_ms - latestKnownMtimeRef.current) > 1
          ) {
            const diskRead = await invoke<ReadFileResult>("ReadFile", {
              path: activePath,
              encoding: "utf8",
            });
            if (diskRead.content !== savedContentRef.current) {
              setExternalConflict(true);
              return;
            }
          }
        }

        const contentToWrite = draftContentRef.current;
        await invoke("WriteFile", {
          path: activePath,
          content: contentToWrite,
          encoding: "utf8",
        });

        const statAfter = await invoke<StatPathResult>("StatPath", {
          path: activePath,
        });
        latestKnownMtimeRef.current = statAfter.mtime_ms;
        savedContentRef.current = contentToWrite;
        setSavedContent(contentToWrite);
        setExternalConflict(false);
        closeGuardSentRef.current = false;

        await invoke("SetAppWindowState", {
          title: statAfter.name,
          target: { path: statAfter.path },
          close_guard: false,
        }).catch(() => undefined);

        setJustSaved(true);
        if (saveFeedbackTimerRef.current !== null) {
          clearTimeout(saveFeedbackTimerRef.current);
        }
        saveFeedbackTimerRef.current = setTimeout(() => {
          saveFeedbackTimerRef.current = null;
          setJustSaved(false);
        }, 1400);
      } catch (err) {
        if (!isPermissionDeniedError(err)) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      } finally {
        savingInFlightRef.current = false;
        setSaving(false);
      }
    },
    [activePath]
  );

  useEffect(() => {
    if (!activePath) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePath, handleSave]);

  const fileExt = activePath ? extractExtension(activePath) : "";
  const isMarkdown = fileExt === "md" || fileExt === "markdown";
  const langLabel = formatLanguageLabel(fileExt);
  const showRaw = viewTab === "raw" || viewTab === "split";
  const showPreview = viewTab === "preview" || viewTab === "split";

  return (
    <ThemeContext.Provider value={theme}>
      <div
        style={{
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: theme.windowInnerSheet.fill,
        }}
      >
        {activePath === null ? (
          <ArtifactWelcomeView
            appId="editor"
            embedded
            records={recentRecords}
            locale={env.locale}
            onOpenRecord={(path) => {
              void loadTargetFile(path, false);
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
                    `无法读取 "${activePath}"。请在「设置 -> 应用管理 -> 文本」中开启对应目录权限后重试。`,
                    `Cannot read "${activePath}". Enable directory access under Settings -> Apps -> Text and retry.`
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
                  onClick={() => void loadTargetFile(activePath, true)}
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
              }}
            >
              <span>{errorMessage}</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadTargetFile(activePath, true)}
              >
                {t("重新加载", "Reload")}
              </Button>
            </div>
          </ArtifactFrame>
        ) : (
          <ArtifactFrame embedded>
            <ArtifactToolbar
              left={
                <SegmentedTabs
                  ariaLabel={t("编辑器视图", "Editor View")}
                  options={[
                    {
                      id: "raw" as const,
                      label: t("原始", "Raw"),
                      icon: (
                        <Code size={12.5} weight="bold" aria-hidden="true" />
                      ),
                    },
                    {
                      id: "split" as const,
                      label: t("分栏", "Split"),
                      icon: (
                        <Columns
                          size={12.5}
                          weight="duotone"
                          aria-hidden="true"
                        />
                      ),
                    },
                    {
                      id: "preview" as const,
                      label: t("预览", "Preview"),
                      icon: (
                        <Eye size={12.5} weight="duotone" aria-hidden="true" />
                      ),
                    },
                  ]}
                  value={viewTab}
                  onChange={(nextTab) => {
                    if (
                      activeVibeSelection &&
                      ((activeVibeSelection.source === "raw" &&
                        nextTab === "preview") ||
                        (activeVibeSelection.source === "preview" &&
                          nextTab === "raw"))
                    ) {
                      clearLocalVibeSelection(true);
                    }
                    setViewTab(nextTab);
                  }}
                  itemDataAttr="data-editor-tab"
                />
              }
              right={
                <>
                  {showRaw && (
                    <>
                      <Switch
                        data-word-wrap-toggle="true"
                        size="sm"
                        aria-label={t("自动换行", "Word Wrap")}
                        label={t("自动换行", "Word Wrap")}
                        checked={wordWrap}
                        onChange={setWordWrap}
                      />
                      <ToolbarDivider />
                    </>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={loading || saving}
                    style={{ height: 26, flexShrink: 0 }}
                    icon={
                      justSaved ? (
                        <Check size={12} weight="bold" aria-hidden="true" />
                      ) : (
                        <FloppyDisk
                          size={12}
                          weight="fill"
                          aria-hidden="true"
                        />
                      )
                    }
                    onClick={() => void handleSave(false)}
                  >
                    {justSaved ? t("已保存", "Saved") : t("保存", "Save")}
                  </Button>
                </>
              }
            />

            {externalConflict && (
              <div
                role="alert"
                style={{
                  padding: "8px 14px",
                  borderBottom: `1px solid ${theme.divider}`,
                  background: theme.dangerSoftBg,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 12.2,
                    fontWeight: 680,
                    color: theme.textPrimary,
                  }}
                >
                  <WarningCircle
                    size={16}
                    weight="fill"
                    aria-hidden="true"
                    color={theme.accentCoral}
                  />
                  <span>
                    {t(
                      "检测到文件在磁盘上已被外部修改，请选择重新加载或覆盖保存。",
                      "File was modified externally on disk. Choose Reload or Overwrite."
                    )}
                  </span>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void loadTargetFile(activePath, true)}
                  >
                    {t("重新加载", "Reload")}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => void handleSave(true)}
                  >
                    {t("覆盖保存", "Overwrite")}
                  </Button>
                </div>
              </div>
            )}

            <div
              style={{
                flex: 1,
                minHeight: 0,
                display: "flex",
              }}
            >
              {loading ? (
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
                  {t("正在加载文件...", "Loading file...")}
                </div>
              ) : (
                <>
                  {showRaw && (
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        minHeight: 0,
                        display: "flex",
                        flexDirection: "column",
                        borderRight:
                          viewTab === "split"
                            ? `1px solid ${theme.divider}`
                            : "none",
                      }}
                    >
                      <CodeMirrorPane
                        value={draftContent}
                        fileExt={fileExt}
                        wordWrap={wordWrap}
                        ariaLabel={t("文本编辑器", "Code Editor")}
                        vibeMode={vibeMode}
                        clearSeq={rawClearSeq}
                        onChange={setDraftContent}
                        onSaveShortcut={() => void handleSave(false)}
                        onVibeSelect={(sel) => handleVibeSelect("raw", sel)}
                        onVibeEmptyClick={handleVibeEmptyClick}
                      />
                    </div>
                  )}

                  {showPreview && (
                    <MarkdownPreviewPane
                      content={draftContent}
                      isMarkdown={isMarkdown}
                      themeMode={env.theme}
                      ariaLabel={t("预览内容", "Preview Content")}
                      vibeMode={vibeMode}
                      clearSeq={previewClearSeq}
                      onVibeSelect={(sel) => handleVibeSelect("preview", sel)}
                      onVibeEmptyClick={handleVibeEmptyClick}
                    />
                  )}
                </>
              )}
            </div>

            <ArtifactStatusBar
              left={
                <span role="status">
                  {viewTab === "raw"
                    ? t(
                        `原始编辑 · ${wordWrap ? "自动换行" : "不换行"}`,
                        `Raw Editor · ${wordWrap ? "Word Wrap" : "No Wrap"}`
                      )
                    : viewTab === "split"
                      ? t(
                          `原始 + 预览分栏 · ${wordWrap ? "自动换行" : "不换行"}`,
                          `Raw + Preview Split · ${wordWrap ? "Word Wrap" : "No Wrap"}`
                        )
                      : t("排版预览", "Rendered Preview")}
                  {activeVibeSelection
                    ? ` · ${t("Vibe 已选定", "Vibe Selected")} ${
                        activeVibeSelection.lineStart ===
                        activeVibeSelection.lineEnd
                          ? `L${activeVibeSelection.lineStart}`
                          : `L${activeVibeSelection.lineStart}-L${activeVibeSelection.lineEnd}`
                      }`
                    : vibeMode
                      ? ` · ${t("Vibe 模式已开启", "Vibe Mode On")}`
                      : ""}
                </span>
              }
              right={
                <>
                  {isDirty ? `${t("未保存", "Unsaved")} · ` : ""}
                  {t(
                    `${draftContent.length} 字符`,
                    `${draftContent.length} chars`
                  )}{" "}
                  · {langLabel}
                </>
              }
            />
          </ArtifactFrame>
        )}
      </div>
    </ThemeContext.Provider>
  );
}
