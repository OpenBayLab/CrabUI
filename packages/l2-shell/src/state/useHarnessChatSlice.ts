import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AttachedWindowContext,
  BootstrapSnapshot,
  ChatPathAttachment,
  ChatSessionRecord,
  FsEntryItem,
  HarnessCliActionKey,
  HarnessConfigItem,
  HarnessesConfig,
  MessageArtifact,
  ReasoningEffortLevel,
  SessionMessageRecord,
  ShellBridgeClient,
  SystemNotificationRecord,
  VibeCommentItem,
  WorkspaceSummary,
} from "@crabui/shell-bridge";
import {
  normalizeModelEffortsList,
  pickPreferredEffort,
  resolveConfiguredModelEfforts,
  resolveEffectiveModelEfforts,
  sanitizeEffortToken,
  type AppId,
  type LocaleId,
} from "@crabui/ui";
import { emptyCliMappings, cliExecutableToken } from "@crabui/shell-bridge";
import type { SettingsSection, WindowOpenOptions } from "./windowHelpers";

export interface SystemToastItem {
  id: string;
  title: string;
  detail?: string;
  tone?: "success" | "warning";
  permissionAppId?: AppId;
}

export function useHarnessChatSlice({
  bridgeRef,
  locale,
  workspaces,
  openApp,
  openSettingsInternal,
  onUserTurn,
  statPath,
  activateFsEntry,
  openArtifactFileInAgentRight,
  getAttachedAgentWindows,
}: {
  bridgeRef: React.MutableRefObject<ShellBridgeClient | null>;
  locale: LocaleId;
  workspaces: WorkspaceSummary[];
  openApp: (appId: AppId, options?: WindowOpenOptions) => string;
  openSettingsInternal: (
    section: SettingsSection,
    opts?: { harnessId?: string | null; appId?: string | null }
  ) => void;
  onUserTurn: (sessionId: string, turnId: string) => void;
  statPath: (relPath: string) => Promise<FsEntryItem>;
  activateFsEntry: (
    entry: FsEntryItem,
    context: { surface: "desktop" } | { surface: "files"; winId: string }
  ) => void;
  openArtifactFileInAgentRight: (filePath: string, dirPath: string) => void;
  getAttachedAgentWindows: () => AttachedWindowContext[];
}) {
  const [harnessesConfig, setHarnessesConfig] = useState<HarnessesConfig>({
    default_harness_id: "",
    items: [],
  });
  const [selectedSettingsHarnessId, setSelectedSettingsHarnessId] = useState<
    string | null
  >(null);

  const [sessions, setSessions] = useState<ChatSessionRecord[]>([]);
  const [activeSessionId, setActiveSessionIdState] = useState<string | null>(
    null
  );
  const [draftWorkspaceId, setDraftWorkspaceId] = useState<string>("ws-desktop");
  const [draftHarnessId, setDraftHarnessIdState] = useState<string>("");
  const [agentModelId, setAgentModelIdState] = useState<string>("");
  const [reasoningEffortId, setReasoningEffortIdState] =
    useState<ReasoningEffortLevel>("");

  const [pathAttachments, setPathAttachments] = useState<ChatPathAttachment[]>(
    []
  );
  const [vibeComments, setVibeComments] = useState<VibeCommentItem[]>([]);
  const [notifications, setNotifications] = useState<
    SystemNotificationRecord[]
  >([]);
  const [systemToasts, setSystemToasts] = useState<SystemToastItem[]>([]);

  const harnessesConfigRef = useRef(harnessesConfig);
  const harnessMutationSeqRef = useRef(0);
  const modelMutationSeqByHarnessRef = useRef<Record<string, number>>({});
  const inFlightHarnessSavesRef = useRef(0);
  const lastHarnessSavePromiseRef = useRef<Promise<unknown>>(Promise.resolve());
  const prevDefaultHarnessRef = useRef<string>("");
  const toastTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );
  const attachmentSeqRef = useRef(1);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      Object.values(timers).forEach((t) => clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    if (workspaces.length === 0) return;
    if (!workspaces.some((w) => w.id === draftWorkspaceId)) {
      setDraftWorkspaceId(workspaces[0].id);
    }
  }, [draftWorkspaceId, workspaces]);

  const activeSession =
    activeSessionId !== null
      ? sessions.find((s) => s.id === activeSessionId) ?? null
      : null;

  const effectiveHarnessId = activeSession
    ? activeSession.harness_id
    : draftHarnessId;

  useEffect(() => {
    const items = harnessesConfig.items;
    if (items.length === 0) return;
    const h =
      (effectiveHarnessId
        ? items.find((i) => i.id === effectiveHarnessId)
        : undefined) ?? items.find((i) => i.enabled);
    if (!h) return;
    const activeModel =
      h.models.length > 0
        ? h.models.find((m) => m.id === agentModelId) ?? h.models[0]
        : undefined;
    const nextModelId = activeModel ? activeModel.id : "";
    if (nextModelId !== agentModelId) {
      setAgentModelIdState(nextModelId);
    }
    const validEfforts = activeModel
      ? resolveEffectiveModelEfforts(activeModel, h)
      : [];
    const nextEffort = pickPreferredEffort(validEfforts, reasoningEffortId);
    if (nextEffort !== reasoningEffortId) {
      setReasoningEffortIdState(nextEffort);
    }
  }, [
    agentModelId,
    effectiveHarnessId,
    harnessesConfig.items,
    reasoningEffortId,
  ]);

  const refreshHarnessModels = useCallback(
    async (harnessId: string) => {
      const client = bridgeRef.current;
      if (!client || !harnessId) return;

      const startModelSeq =
        modelMutationSeqByHarnessRef.current[harnessId] ?? 0;
      const preRefreshItem = harnessesConfigRef.current.items.find(
        (i) => i.id === harnessId
      );
      const preRefreshModelIds = new Set(
        (preRefreshItem?.models ?? []).map((m) => m.id)
      );
      inFlightHarnessSavesRef.current += 1;
      const refreshPromise = lastHarnessSavePromiseRef.current
        .catch(() => undefined)
        .then(() =>
          client.call<{
            harnesses?: HarnessesConfig;
            refreshed?: boolean;
          }>("harness.refreshModels", { harness_id: harnessId })
        )
        .then((res) => {
          const freshItem = res?.harnesses?.items.find(
            (i) => i.id === harnessId
          );
          if (freshItem) {
            const concurrentModelMutation =
              (modelMutationSeqByHarnessRef.current[harnessId] ?? 0) !==
              startModelSeq;
            const merged: HarnessesConfig = {
              ...harnessesConfigRef.current,
              items: harnessesConfigRef.current.items.map((item) => {
                if (item.id !== harnessId) return item;
                if (!concurrentModelMutation) {
                  return { ...item, models: freshItem.models };
                }
                const localById = new Map(item.models.map((m) => [m.id, m]));
                const freshIds = new Set(freshItem.models.map((m) => m.id));
                const nextModels = freshItem.models.map((fm) => {
                  const local = localById.get(fm.id);
                  if (local && Array.isArray(local.efforts)) {
                    return { ...fm, label: local.label, efforts: [...local.efforts] };
                  }
                  return fm;
                });
                for (const localModel of item.models) {
                  if (
                    !freshIds.has(localModel.id) &&
                    !preRefreshModelIds.has(localModel.id)
                  ) {
                    nextModels.push(localModel);
                  }
                }
                return { ...item, models: nextModels };
              }),
            };
            harnessesConfigRef.current = merged;
            setHarnessesConfig(merged);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          inFlightHarnessSavesRef.current = Math.max(
            0,
            inFlightHarnessSavesRef.current - 1
          );
        });

      lastHarnessSavePromiseRef.current = refreshPromise;
      await refreshPromise;
    },
    [bridgeRef]
  );

  const persistHarnessesConfig = useCallback(
    (updater: (prev: HarnessesConfig) => HarnessesConfig) => {
      harnessMutationSeqRef.current += 1;
      const snapshotSeq = harnessMutationSeqRef.current;
      const next = updater(harnessesConfigRef.current);
      harnessesConfigRef.current = next;
      setHarnessesConfig(next);
      prevDefaultHarnessRef.current = next.default_harness_id;

      const client = bridgeRef.current;
      if (!client) return Promise.resolve(next);

      inFlightHarnessSavesRef.current += 1;
      const savePromise = lastHarnessSavePromiseRef.current
        .catch(() => undefined)
        .then(() =>
          client.call<{ harnesses: HarnessesConfig }>(
            "harness.saveConfig",
            harnessesConfigRef.current
          )
        )
        .then((res) => {
          if (
            res?.harnesses &&
            inFlightHarnessSavesRef.current <= 1 &&
            harnessMutationSeqRef.current === snapshotSeq
          ) {
            harnessesConfigRef.current = res.harnesses;
            setHarnessesConfig(res.harnesses);
          }
          return res?.harnesses ?? harnessesConfigRef.current;
        })
        .finally(() => {
          inFlightHarnessSavesRef.current = Math.max(
            0,
            inFlightHarnessSavesRef.current - 1
          );
        });

      lastHarnessSavePromiseRef.current = savePromise;
      return savePromise;
    },
    [bridgeRef]
  );

  const setDraftHarnessId = useCallback(
    (harnessId: string) => {
      setDraftHarnessIdState(harnessId);
      void refreshHarnessModels(harnessId);
    },
    [refreshHarnessModels]
  );

  const setDefaultHarnessId = useCallback(
    (harnessId: string) => {
      void persistHarnessesConfig((prev) => ({
        ...prev,
        default_harness_id: harnessId,
      }));
      setDraftHarnessIdState(harnessId);
      void refreshHarnessModels(harnessId);
    },
    [persistHarnessesConfig, refreshHarnessModels]
  );

  const toggleHarnessEnabled = useCallback(
    (harnessId: string) => {
      let newlyPromotedId = "";
      let allDisabled = false;
      void persistHarnessesConfig((prev) => {
        const nextItems = prev.items.map((h) =>
          h.id === harnessId ? { ...h, enabled: !h.enabled } : h
        );
        const enabledItems = nextItems.filter((h) => h.enabled);
        if (enabledItems.length === 0) {
          allDisabled = true;
          return {
            default_harness_id: "",
            items: nextItems,
          };
        }
        const defaultStillEnabled = enabledItems.some(
          (h) => h.id === prev.default_harness_id
        );
        const nextDefault = defaultStillEnabled
          ? prev.default_harness_id
          : enabledItems[0].id;
        if (!defaultStillEnabled) {
          newlyPromotedId = nextDefault;
        }
        return {
          default_harness_id: nextDefault,
          items: nextItems,
        };
      });
      if (allDisabled) {
        setDraftHarnessIdState("");
      } else if (newlyPromotedId) {
        setDraftHarnessIdState(newlyPromotedId);
        void refreshHarnessModels(newlyPromotedId);
      } else {
        setDraftHarnessIdState((cur) => {
          const curEnabled = harnessesConfigRef.current.items.some(
            (h) => h.id === cur && h.enabled
          );
          return curEnabled
            ? cur
            : harnessesConfigRef.current.default_harness_id;
        });
      }
    },
    [persistHarnessesConfig, refreshHarnessModels]
  );

  const updateHarnessBinary = useCallback(
    (harnessId: string, binary: string) => {
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) => {
          if (h.id !== harnessId) return h;
          const previous = cliExecutableToken(h.binary);
          const cli_mappings = { ...h.cli_mappings };
          for (const key of Object.keys(cli_mappings) as HarnessCliActionKey[]) {
            const template = cli_mappings[key];
            if (h.binary.trim() && binary.trim() && (template === previous || template.startsWith(previous + " "))) {
              cli_mappings[key] = cliExecutableToken(binary) + template.slice(previous.length);
            }
          }
          return { ...h, binary, cli_mappings };
        }),
      }));
    },
    [persistHarnessesConfig]
  );

  const updateHarnessCliMapping = useCallback(
    (
      harnessId: string,
      actionKey: HarnessCliActionKey,
      template: string
    ) => {
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) =>
          h.id === harnessId
            ? {
                ...h,
                cli_mappings: {
                  ...h.cli_mappings,
                  [actionKey]: template,
                },
              }
            : h
        ),
      }));
    },
    [persistHarnessesConfig]
  );

  const resetHarnessCliMappings = useCallback(
    async (harnessId: string) => {
      harnessMutationSeqRef.current += 1;
      await lastHarnessSavePromiseRef.current.catch(() => undefined);
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client.call<{ harnesses: HarnessesConfig }>(
        "harness.resetCliMappings",
        { harness_id: harnessId }
      );
      if (res?.harnesses) {
        harnessesConfigRef.current = res.harnesses;
        setHarnessesConfig(res.harnesses);
      }
    },
    [bridgeRef]
  );

  const addHarnessSlashCommand = useCallback(
    (
      harnessId: string,
      rawCommand: string,
      rawLabel: string,
      rawDescription: string
    ) => {
      const cleaned = rawCommand.trim().replace(/\s+/g, "-");
      if (!cleaned) return;
      const normalizedCmd = cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
      if (normalizedCmd.length < 2) return;
      const label = rawLabel.trim() || normalizedCmd.slice(1);
      const description =
        rawDescription.trim() ||
        (locale === "en-US"
          ? `Execute ${normalizedCmd} via CLI`
          : `通过 CLI 执行 ${normalizedCmd} 专属指令`);

      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) => {
          if (h.id !== harnessId) return h;
          const existingIdx = h.slash_commands.findIndex(
            (c) => c.command.toLowerCase() === normalizedCmd.toLowerCase()
          );
          if (existingIdx >= 0) {
            return {
              ...h,
              slash_commands: h.slash_commands.map((c, idx) =>
                idx === existingIdx
                  ? { ...c, command: normalizedCmd, label, description }
                  : c
              ),
            };
          }
          return {
            ...h,
            slash_commands: [
              ...h.slash_commands,
              {
                id: `cmd-${harnessId}-${Date.now()}`,
                command: normalizedCmd,
                label,
                description,
              },
            ],
          };
        }),
      }));
    },
    [locale, persistHarnessesConfig]
  );

  const removeHarnessSlashCommand = useCallback(
    (harnessId: string, cmdId: string) => {
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) =>
          h.id === harnessId
            ? {
                ...h,
                slash_commands: h.slash_commands.filter((c) => c.id !== cmdId),
              }
            : h
        ),
      }));
    },
    [persistHarnessesConfig]
  );

  const bumpModelMutationSeq = useCallback((harnessId: string) => {
    modelMutationSeqByHarnessRef.current[harnessId] =
      (modelMutationSeqByHarnessRef.current[harnessId] ?? 0) + 1;
  }, []);

  const addHarnessModel = useCallback(
    (
      harnessId: string,
      rawId: string,
      rawLabel: string,
      rawVendor: string,
      initialEfforts?: readonly string[]
    ) => {
      const id = rawId.trim();
      if (!id) return;
      bumpModelMutationSeq(harnessId);
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) => {
          if (h.id !== harnessId) return h;
          const label = rawLabel.trim() || id;
          const vendor = rawVendor.trim() || h.vendor;
          const existingIdx = h.models.findIndex((m) => m.id === id);
          if (existingIdx >= 0) {
            return {
              ...h,
              models: h.models.map((m, idx) =>
                idx === existingIdx
                  ? {
                      ...m,
                      label,
                      vendor,
                      ...(initialEfforts !== undefined
                        ? { efforts: normalizeModelEffortsList(initialEfforts) }
                        : {}),
                    }
                  : m
              ),
            };
          }
          const efforts =
            initialEfforts !== undefined
              ? normalizeModelEffortsList(initialEfforts)
              : undefined;
          return {
            ...h,
            models: [...h.models, { id, label, vendor, efforts }],
          };
        }),
      }));
    },
    [bumpModelMutationSeq, persistHarnessesConfig]
  );

  const removeHarnessModel = useCallback(
    (harnessId: string, modelId: string) => {
      bumpModelMutationSeq(harnessId);
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) =>
          h.id === harnessId
            ? {
                ...h,
                models: h.models.filter((m) => m.id !== modelId),
              }
            : h
        ),
      }));
    },
    [bumpModelMutationSeq, persistHarnessesConfig]
  );

  const toggleHarnessModelEffort = useCallback(
    (harnessId: string, modelId: string, rawEffort: string) => {
      const token = sanitizeEffortToken(rawEffort);
      if (!token) return;
      bumpModelMutationSeq(harnessId);
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) => {
          if (h.id !== harnessId) return h;
          return {
            ...h,
            models: h.models.map((m) => {
              if (m.id !== modelId) return m;
              const cur = resolveConfiguredModelEfforts(m);
              const next = cur.includes(token)
                ? cur.filter((item) => item !== token)
                : normalizeModelEffortsList([...cur, token]);
              return { ...m, efforts: next };
            }),
          };
        }),
      }));
    },
    [bumpModelMutationSeq, persistHarnessesConfig]
  );

  const addHarnessModelCustomEffort = useCallback(
    (harnessId: string, modelId: string, rawEffort: string) => {
      const token = sanitizeEffortToken(rawEffort);
      if (!token) return;
      bumpModelMutationSeq(harnessId);
      void persistHarnessesConfig((prev) => ({
        ...prev,
        items: prev.items.map((h) => {
          if (h.id !== harnessId) return h;
          return {
            ...h,
            models: h.models.map((m) => {
              if (m.id !== modelId) return m;
              const cur = resolveConfiguredModelEfforts(m);
              return {
                ...m,
                efforts: normalizeModelEffortsList([...cur, token]),
              };
            }),
          };
        }),
      }));
    },
    [bumpModelMutationSeq, persistHarnessesConfig]
  );

  const registerCustomHarness = useCallback(
    (rawName: string, rawBinary: string, rawVendor: string): string => {
      const name = rawName.trim();
      const binary = rawBinary.trim();
      if (!name || !binary) return "";
      const vendor =
        rawVendor.trim() || (locale === "en-US" ? "Custom CLI" : "自定义 CLI");
      const id = `harness-custom-${Date.now()}`;

      const nextItem: HarnessConfigItem = {
        id,
        name,
        vendor,
        binary,
        description:
          locale === "en-US"
            ? `Custom CLI harness mapped to "${binary}"`
            : `通过「${binary}」命令行接口接入的自定义 Harness`,
        enabled: false,
        is_custom: true,
        models: [],
        cli_mappings: emptyCliMappings(),
        slash_commands: [],
      };
      void persistHarnessesConfig((prev) => ({ ...prev, items: [...prev.items, nextItem] }));
      return id;
    },
    [locale, persistHarnessesConfig]
  );

  const removeCustomHarness = useCallback(
    (harnessId: string) => {
      void persistHarnessesConfig((prev) => {
        const target = prev.items.find((h) => h.id === harnessId);
        if (!target || !target.is_custom) return prev;
        const remaining = prev.items.filter((h) => h.id !== harnessId);
        const fallback = remaining.find((h) => h.enabled);
        const nextDefault =
          prev.default_harness_id === harnessId
            ? (fallback?.id ?? "")
            : prev.default_harness_id;
        if (draftHarnessId === harnessId) {
          setDraftHarnessIdState(fallback?.id ?? "");
        }
        return {
          default_harness_id: nextDefault,
          items: remaining,
        };
      });
    },
    [draftHarnessId, persistHarnessesConfig]
  );

  const setActiveSessionId = useCallback(
    (sessionId: string | null) => {
      setActiveSessionIdState(sessionId);
      if (sessionId && bridgeRef.current) {
        void bridgeRef.current
          .call("session.activate", { session_id: sessionId })
          .catch(() => undefined);
      }
    },
    [bridgeRef]
  );

  const setAgentModelId = useCallback(
    (modelId: string) => {
      setAgentModelIdState(modelId);
      const items = harnessesConfigRef.current.items;
      const targetHarness =
        (effectiveHarnessId
          ? items.find((i) => i.id === effectiveHarnessId)
          : undefined) ?? items.find((i) => i.enabled);
      if (targetHarness) {
        const chosenModel =
          targetHarness.models.length > 0
            ? targetHarness.models.find((m) => m.id === modelId) ??
              targetHarness.models[0]
            : undefined;
        const validEfforts = chosenModel
          ? resolveEffectiveModelEfforts(chosenModel, targetHarness)
          : [];
        setReasoningEffortIdState((curEffort) => {
          const nextEffort = pickPreferredEffort(validEfforts, curEffort);
          if (
            activeSessionId &&
            bridgeRef.current &&
            nextEffort &&
            nextEffort !== curEffort
          ) {
            void bridgeRef.current
              .call("session.setReasoningEffort", {
                session_id: activeSessionId,
                reasoning_effort: nextEffort,
              })
              .catch(() => undefined);
          }
          return nextEffort;
        });
      }
      if (activeSessionId && bridgeRef.current && modelId.trim()) {
        void bridgeRef.current
          .call("session.selectModel", {
            session_id: activeSessionId,
            model_id: modelId,
          })
          .catch(() => undefined);
      }
    },
    [activeSessionId, bridgeRef, effectiveHarnessId]
  );

  const setReasoningEffortId = useCallback(
    (effort: ReasoningEffortLevel) => {
      setReasoningEffortIdState(effort);
      if (activeSessionId && bridgeRef.current) {
        void bridgeRef.current
          .call("session.setReasoningEffort", {
            session_id: activeSessionId,
            reasoning_effort: effort,
          })
          .catch(() => undefined);
      }
    },
    [activeSessionId, bridgeRef]
  );

  const startNewSession = useCallback(
    (harnessId?: string, workspaceId?: string) => {
      const items = harnessesConfigRef.current.items;
      const defId = harnessesConfigRef.current.default_harness_id;
      const chosenHarness =
        (harnessId && items.find((h) => h.id === harnessId && h.enabled)) ??
        items.find((h) => h.id === defId && h.enabled) ??
        items.find((h) => h.enabled);
      setDraftHarnessIdState(chosenHarness ? chosenHarness.id : "");
      if (workspaceId && workspaces.some((w) => w.id === workspaceId)) {
        setDraftWorkspaceId(workspaceId);
      }
      setActiveSessionIdState(null);
    },
    [workspaces]
  );

  const renameSession = useCallback(
    async (sessionId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, title: trimmed } : s))
      );
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ sessions?: ChatSessionRecord[] }>("session.rename", {
          session_id: sessionId,
          title: trimmed,
        })
        .catch(() => null);
      if (res?.sessions) {
        setSessions(res.sessions);
      }
    },
    [bridgeRef]
  );

  const deleteSession = useCallback(
    async (sessionId: string) => {
      const client = bridgeRef.current;
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.id === sessionId);
        const remaining = prev.filter((s) => s.id !== sessionId);
        setActiveSessionIdState((cur) => {
          if (cur !== sessionId) return cur;
          if (remaining.length === 0) return null;
          return remaining[Math.min(Math.max(0, idx), remaining.length - 1)].id;
        });
        return remaining;
      });
      if (!client) return;
      const res = await client
        .call<{ sessions?: ChatSessionRecord[] }>("session.delete", {
          session_id: sessionId,
        })
        .catch(() => null);
      if (res?.sessions) {
        setSessions(res.sessions);
      }
    },
    [bridgeRef]
  );

  const clearWorkspaceSessions = useCallback(
    async (workspaceId: string) => {
      const client = bridgeRef.current;
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.workspace_id !== workspaceId);
        setActiveSessionIdState((cur) => {
          if (!cur) return null;
          if (remaining.some((s) => s.id === cur)) return cur;
          return remaining[0]?.id ?? null;
        });
        return remaining;
      });
      if (!client) return;
      const res = await client
        .call<{ sessions?: ChatSessionRecord[] }>("session.clearByWorkspace", {
          workspace_id: workspaceId,
        })
        .catch(() => null);
      if (res?.sessions) {
        setSessions(res.sessions);
      }
    },
    [bridgeRef]
  );

  const appendPathAttachments = useCallback(
    (incoming: ReadonlyArray<Omit<ChatPathAttachment, "id">>) => {
      if (incoming.length === 0) return;
      setPathAttachments((prev) => {
        const existingPaths = new Set(prev.map((p) => p.path));
        const next = [...prev];
        for (const item of incoming) {
          if (!item.path || existingPaths.has(item.path)) continue;
          existingPaths.add(item.path);
          next.push({
            id: `att-${Date.now()}-${attachmentSeqRef.current++}`,
            kind: item.kind,
            name: item.name,
            path: item.path,
          });
        }
        return next;
      });
    },
    []
  );

  const removePathAttachment = useCallback((id: string) => {
    setPathAttachments((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const clearPathAttachments = useCallback(() => {
    setPathAttachments([]);
  }, []);

  const appendVibeComment = useCallback(
    (incoming: Omit<VibeCommentItem, "id">): VibeCommentItem => {
      const item: VibeCommentItem = {
        ...incoming,
        id: `vibe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      setVibeComments((prev) => [...prev, item]);
      return item;
    },
    []
  );

  const removeVibeComment = useCallback((id: string) => {
    setVibeComments((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const clearVibeComments = useCallback(() => {
    setVibeComments([]);
  }, []);

  const sendUserMessage = useCallback(
    async (rawContent: string) => {
      const trimmed = rawContent.trim();
      if (!trimmed && vibeComments.length === 0) return;
      const client = bridgeRef.current;
      if (!client) return;

      const currentSess =
        activeSessionId !== null
          ? sessions.find((s) => s.id === activeSessionId) ?? null
          : null;

      const targetWorkspaceId = currentSess
        ? currentSess.workspace_id
        : draftWorkspaceId;
      const targetHarnessId = currentSess
        ? currentSess.harness_id
        : draftHarnessId;
      const targetHarness = harnessesConfigRef.current.items.find(
        (h) => h.id === targetHarnessId && h.enabled
      );
      if (!targetHarness) {
        openSettingsInternal(
          "harness",
          targetHarnessId ? { harnessId: targetHarnessId } : undefined
        );
        return;
      }

      const activeModel =
        targetHarness.models.length > 0
          ? targetHarness.models.find((m) => m.id === agentModelId) ??
            targetHarness.models[0]
          : undefined;
      const validEfforts = activeModel
        ? resolveEffectiveModelEfforts(activeModel, targetHarness)
        : [];
      const effectiveEffort = pickPreferredEffort(
        validEfforts,
        reasoningEffortId
      );

      const attachedWindows = getAttachedAgentWindows();
      const attachedPaths =
        pathAttachments.length > 0 ? [...pathAttachments] : undefined;
      const attachedVibes =
        vibeComments.length > 0 ? [...vibeComments] : undefined;

      setPathAttachments([]);
      setVibeComments([]);

      const res = await client.call<{
        session: ChatSessionRecord;
        turn_id: string;
      }>("session.sendMessage", {
        session_id: currentSess?.id,
        workspace_id: targetWorkspaceId,
        harness_id: targetHarnessId,
        content: rawContent,
        model_id: activeModel?.id || undefined,
        reasoning_effort: effectiveEffort || undefined,
        attached_windows:
          attachedWindows.length > 0 ? attachedWindows : undefined,
        path_attachments: attachedPaths,
        vibe_comments: attachedVibes,
      });

      if (res?.session) {
        if (trimmed) onUserTurn(res.session.id, res.turn_id);
        setSessions((prev) => {
          const exists = prev.some((s) => s.id === res.session.id);
          if (exists) {
            return prev.map((s) =>
              s.id === res.session.id ? res.session : s
            );
          }
          return [res.session, ...prev];
        });
        setActiveSessionIdState(res.session.id);
      }
    },
    [
      activeSessionId,
      agentModelId,
      bridgeRef,
      draftHarnessId,
      draftWorkspaceId,
      getAttachedAgentWindows,
      openSettingsInternal,
      onUserTurn,
      pathAttachments,
      reasoningEffortId,
      sessions,
      vibeComments,
    ]
  );

  const abortSession = useCallback(
    async (sessionId: string) => {
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ sessions?: ChatSessionRecord[] }>("session.abort", {
          session_id: sessionId,
        })
        .catch(() => null);
      if (res?.sessions) {
        setSessions(res.sessions);
      }
    },
    [bridgeRef]
  );

  const openWorkspaceDirectory = useCallback(
    (workspaceIdOrRelDir: string) => {
      if (workspaceIdOrRelDir.startsWith("workspaces/")) {
        openApp("files", {
          dirPath: workspaceIdOrRelDir,
          location: "agent_right",
        });
        return;
      }
      const ws =
        workspaces.find(
          (w) =>
            w.id === workspaceIdOrRelDir || w.name === workspaceIdOrRelDir
        ) ?? workspaces[0];
      openApp("files", {
        dirPath: ws ? `workspaces/${ws.name}` : "workspaces/desktop",
        location: "agent_right",
      });
    },
    [openApp, workspaces]
  );

  const openArtifactInView = useCallback(
    (artifact: MessageArtifact, mode: "file" | "folder") => {
      if (mode === "folder") {
        openApp("files", {
          dirPath: artifact.dir_path,
          selectRelPath: artifact.path,
          location: "agent_right",
        });
        return;
      }
      openArtifactFileInAgentRight(artifact.path, artifact.dir_path);
    },
    [openApp, openArtifactFileInAgentRight]
  );

  const dismissSystemToast = useCallback((id: string) => {
    const timer = toastTimersRef.current[id];
    if (timer) {
      clearTimeout(timer);
      delete toastTimersRef.current[id];
    }
    setSystemToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushSystemToast = useCallback(
    (
      title: string,
      detail?: string,
      opts?: {
        tone?: "success" | "warning";
        permissionAppId?: AppId;
        durationMs?: number;
      }
    ) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setSystemToasts((prev) => [
        ...prev.slice(-2),
        {
          id,
          title,
          detail,
          tone: opts?.tone,
          permissionAppId: opts?.permissionAppId,
        },
      ]);
      toastTimersRef.current[id] = setTimeout(() => {
        delete toastTimersRef.current[id];
        setSystemToasts((prev) => prev.filter((item) => item.id !== id));
      }, opts?.durationMs ?? 2400);
    },
    []
  );

  const markNotificationRead = useCallback(
    async (id: string) => {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n))
      );
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ notifications?: SystemNotificationRecord[] }>(
          "notification.markRead",
          { id }
        )
        .catch(() => null);
      if (res?.notifications) {
        setNotifications(res.notifications);
      }
    },
    [bridgeRef]
  );

  const dismissNotification = useCallback(
    async (id: string) => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      const client = bridgeRef.current;
      if (!client) return;
      const res = await client
        .call<{ notifications?: SystemNotificationRecord[] }>(
          "notification.dismiss",
          { id }
        )
        .catch(() => null);
      if (res?.notifications) {
        setNotifications(res.notifications);
      }
    },
    [bridgeRef]
  );

  const clearAllNotifications = useCallback(async () => {
    setNotifications([]);
    const client = bridgeRef.current;
    if (!client) return;
    await client.call("notification.clearAll").catch(() => undefined);
  }, [bridgeRef]);

  const openNotificationTarget = useCallback(
    (id: string) => {
      const notif = notifications.find((n) => n.id === id);
      void markNotificationRead(id);
      if (!notif) return;

      const targetAppId = notif.target_app_id;
      const targetPath = notif.target?.path;
      const params = notif.target?.params ?? {};

      if (targetAppId === "settings" || typeof params.section === "string") {
        const rawSec = String(params.section ?? "appearance");
        const sec: SettingsSection =
          rawSec === "appearance" ||
          rawSec === "typography" ||
          rawSec === "harness" ||
          rawSec === "apps" ||
          rawSec === "storage"
            ? rawSec
            : "appearance";
        const harnessId =
          typeof params.harness_id === "string" ? params.harness_id : undefined;
        const appId =
          typeof params.app_id === "string" ? params.app_id : undefined;
        openSettingsInternal(sec, { harnessId, appId });
        return;
      }

      if (
        targetAppId === "agent-chat" ||
        typeof params.session_id === "string" ||
        (!targetAppId && !targetPath && notif.source?.session_id)
      ) {
        const targetSessionId =
          typeof params.session_id === "string"
            ? params.session_id
            : notif.source?.session_id ?? null;
        openApp("agent-chat");
        if (targetSessionId) {
          setActiveSessionId(targetSessionId);
        }
        return;
      }

      if (targetAppId === "files") {
        const selectPath =
          typeof params.select_path === "string"
            ? params.select_path
            : undefined;
        openApp("files", {
          dirPath: targetPath ?? "workspaces/desktop",
          selectRelPath: selectPath,
        });
        return;
      }

      if (targetAppId && targetAppId !== "settings") {
        const openedWin = openApp(targetAppId, {
          target: notif.target ?? null,
          targetPath,
        });
        if (openedWin) {
          return;
        }
      }

      if (targetPath) {
        void statPath(targetPath)
          .then((entry) => {
            activateFsEntry(entry, { surface: "desktop" });
          })
          .catch(() => {
            const parent =
              targetPath.split("/").slice(0, -1).join("/") ||
              "workspaces/desktop";
            openApp("files", {
              dirPath: parent,
              selectRelPath: targetPath,
            });
          });
        return;
      }

      if (notif.sender_app_id && notif.sender_app_id !== "settings") {
        openApp(notif.sender_app_id, {
          target: notif.target ?? null,
        });
        return;
      }

      if (notif.source?.session_id) {
        openApp("agent-chat");
        setActiveSessionId(notif.source.session_id);
      }
    },
    [
      activateFsEntry,
      markNotificationRead,
      notifications,
      openApp,
      openSettingsInternal,
      setActiveSessionId,
      statPath,
    ]
  );

  const applyBootstrapData = useCallback(
    (snap: BootstrapSnapshot) => {
      if (snap.harnesses) {
        harnessesConfigRef.current = snap.harnesses;
        setHarnessesConfig(snap.harnesses);
        prevDefaultHarnessRef.current = snap.harnesses.default_harness_id;
        const enabledDefault =
          snap.harnesses.items.find(
            (h) => h.id === snap.harnesses?.default_harness_id && h.enabled
          ) ?? snap.harnesses.items.find((h) => h.enabled);
        if (enabledDefault) {
          setDraftHarnessIdState(enabledDefault.id);
          if (enabledDefault.models.length > 0) {
            setAgentModelIdState(enabledDefault.models[0].id);
          }
          void refreshHarnessModels(enabledDefault.id);
        } else {
          setDraftHarnessIdState("");
        }
      }
      if (snap.sessions) {
        setSessions(snap.sessions);
      }
      if (snap.notifications) {
        setNotifications(snap.notifications);
      }
    },
    [refreshHarnessModels]
  );

  const handleHarnessesChanged = useCallback(
    (next: HarnessesConfig) => {
      if (inFlightHarnessSavesRef.current > 0) {
        return;
      }
      const prevDef = prevDefaultHarnessRef.current;
      prevDefaultHarnessRef.current = next.default_harness_id;
      harnessesConfigRef.current = next;
      setHarnessesConfig(next);

      setDraftHarnessIdState((curDraft) => {
        const enabledItems = next.items.filter((i) => i.enabled);
        if (enabledItems.length === 0) {
          return "";
        }
        if (next.default_harness_id !== prevDef) {
          const defItem = enabledItems.find(
            (i) => i.id === next.default_harness_id
          );
          if (defItem) {
            void refreshHarnessModels(defItem.id);
            return defItem.id;
          }
        }
        const curStillEnabled = enabledItems.some((i) => i.id === curDraft);
        if (curStillEnabled) return curDraft;
        const fallback =
          enabledItems.find((i) => i.id === next.default_harness_id) ??
          enabledItems[0];
        return fallback ? fallback.id : "";
      });
    },
    [refreshHarnessModels]
  );

  const handleSessionsChanged = useCallback((next: ChatSessionRecord[]) => {
    setSessions(next);
    setActiveSessionIdState((cur) => {
      if (!cur) return null;
      if (next.some((s) => s.id === cur)) return cur;
      return next[0]?.id ?? null;
    });
  }, []);

  const handleStreamChunk = useCallback(
    (evt: {
      session_id: string;
      message_id: string;
      chunk: string;
      content: string;
    }) => {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== evt.session_id) return s;
          const hasMsg = s.messages.some((m) => m.id === evt.message_id);
          const nextMessages: SessionMessageRecord[] = hasMsg
            ? s.messages.map((m) =>
                m.id === evt.message_id ? { ...m, content: evt.content } : m
              )
            : [
                ...s.messages,
                {
                  id: evt.message_id,
                  role: "agent",
                  timestamp: new Date().toISOString(),
                  content: evt.content,
                },
              ];
          return {
            ...s,
            running: true,
            messages: nextMessages,
          };
        })
      );
    },
    []
  );

  const handleArtifactsDelivered = useCallback(
    (evt: {
      session_id: string;
      message_id: string;
      artifacts: MessageArtifact[];
    }) => {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== evt.session_id) return s;
          return {
            ...s,
            messages: s.messages.map((m) =>
              m.id === evt.message_id
                ? { ...m, artifacts: evt.artifacts }
                : m
            ),
          };
        })
      );
    },
    []
  );

  const handleTurnCompleted = useCallback(
    (evt: {
      session_id: string;
      message: SessionMessageRecord;
      aborted: boolean;
    }) => {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== evt.session_id) return s;
          const hasMsg = s.messages.some((m) => m.id === evt.message.id);
          const nextMessages = hasMsg
            ? s.messages.map((m) =>
                m.id === evt.message.id ? evt.message : m
              )
            : [...s.messages, evt.message];
          return {
            ...s,
            running: false,
            messages: nextMessages,
          };
        })
      );
    },
    []
  );

  const handleNotificationsPushed = useCallback(
    (evt: {
      notification?: SystemNotificationRecord;
      notifications?: SystemNotificationRecord[];
    }) => {
      if (Array.isArray(evt.notifications)) {
        setNotifications(evt.notifications);
      } else if (evt.notification) {
        const added = evt.notification;
        setNotifications((prev) => [
          added,
          ...prev.filter((n) => n.id !== added.id),
        ]);
      }
    },
    []
  );

  return {
    harnesses: useMemo(() => [...harnessesConfig.items].sort((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true }) || a.id.localeCompare(b.id)
    ), [harnessesConfig.items]),
    defaultHarnessId: harnessesConfig.default_harness_id,
    selectedSettingsHarnessId,
    setSelectedSettingsHarnessId,
    setDefaultHarnessId,
    toggleHarnessEnabled,
    updateHarnessBinary,
    updateHarnessCliMapping,
    resetHarnessCliMappings,
    refreshHarnessModels,
    addHarnessModel,
    removeHarnessModel,
    toggleHarnessModelEffort,
    addHarnessModelCustomEffort,
    addHarnessSlashCommand,
    removeHarnessSlashCommand,
    registerCustomHarness,
    removeCustomHarness,

    sessions,
    activeSessionId,
    setActiveSessionId,
    draftWorkspaceId,
    setDraftWorkspaceId,
    draftHarnessId,
    setDraftHarnessId,
    agentModelId,
    setAgentModelId,
    reasoningEffortId,
    setReasoningEffortId,
    pathAttachments,
    appendPathAttachments,
    removePathAttachment,
    clearPathAttachments,
    vibeComments,
    appendVibeComment,
    removeVibeComment,
    clearVibeComments,
    startNewSession,
    renameSession,
    deleteSession,
    clearWorkspaceSessions,
    sendUserMessage,
    abortSession,
    openWorkspaceDirectory,
    openArtifactInView,

    notifications,
    markNotificationRead,
    dismissNotification,
    clearAllNotifications,
    openNotificationTarget,

    systemToasts,
    pushSystemToast,
    dismissSystemToast,

    applyBootstrapData,
    handleHarnessesChanged,
    handleSessionsChanged,
    handleStreamChunk,
    handleArtifactsDelivered,
    handleTurnCompleted,
    handleNotificationsPushed,
  };
}
