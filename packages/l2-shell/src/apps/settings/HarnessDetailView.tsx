import { canBindSession } from "@crabui/shell-bridge";
import { useState } from "react";
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowUpRight,
  Brain,
  CheckCircle,
  Command,
  Plus,
  TerminalWindow,
  Trash,
  X,
} from "@phosphor-icons/react";
import type {
  HarnessCliActionKey,
  HarnessConfigItem,
} from "@crabui/shell-bridge";
import {
  Button,
  CircleButton,
  REASONING_LEVEL_PRESETS,
  Superellipse,
  SurfaceBox,
  Switch,
  TextField,
  getHarnessDescription,
  getReasoningText,
  getSlashCommandText,
  harnessTemplatesUseEffort,
  resolveConfiguredModelEfforts,
  sanitizeEffortToken,
  useTheme,
  type StandardReasoningEffortId,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";
import {
  SettingsBadgePill,
  SettingsDetailHeroCard,
} from "./SettingsPrimitives";

const CLI_ACTION_GROUPS: Array<{
  id: string;
  groupZh: string;
  groupEn: string;
  items: Array<{
    key: HarnessCliActionKey;
    titleZh: string;
    titleEn: string;
    tokens: string[];
    stdoutBadgeZh?: string;
    stdoutBadgeEn?: string;
  }>;
}> = [
  {
    id: "model-reasoning",
    groupZh: "模型与推理配置",
    groupEn: "Model & Reasoning",
    items: [
      {
        key: "listModels",
        titleZh: "获取模型列表",
        titleEn: "List Available Models",
        tokens: [],
        stdoutBadgeZh: "解析标准输出填充模型菜单",
        stdoutBadgeEn: "Parses stdout for model menu",
      },
      {
        key: "selectModel",
        titleZh: "模型选择",
        titleEn: "Select Model",
        tokens: ["{model}", "{session}"],
      },
      {
        key: "setReasoningEffort",
        titleZh: "设置思考强度",
        titleEn: "Set Reasoning Effort",
        tokens: ["{effort}", "{session}"],
      },
    ],
  },
  {
    id: "session-lifecycle",
    groupZh: "会话生命周期",
    groupEn: "Session Lifecycle",
    items: [
      {
        key: "listSessions",
        titleZh: "获取会话列表",
        titleEn: "List Workspace Sessions",
        tokens: ["{workspace}"],
      },
      {
        key: "createSession",
        titleZh: "新建会话",
        titleEn: "Create Session",
        tokens: ["{session}", "{workspace}"],
      },
      {
        key: "resumeSession",
        titleZh: "恢复 / 切换会话",
        titleEn: "Resume / Switch Session",
        tokens: ["{session}", "{workspace}"],
      },
      {
        key: "renameSession",
        titleZh: "重命名会话",
        titleEn: "Rename Session",
        tokens: ["{session}", "{newName}"],
      },
      {
        key: "deleteSession",
        titleZh: "删除会话",
        titleEn: "Delete Session",
        tokens: ["{session}"],
      },
    ],
  },
  {
    id: "message-execution",
    groupZh: "消息发送与执行控制",
    groupEn: "Message & Execution Control",
    items: [
      {
        key: "sendFirstMessage",
        titleZh: "首轮发送",
        titleEn: "First Message",
        tokens: ["{prompt}", "{workspace}", "{model}", "{effort}"],
        stdoutBadgeZh: "从结构化输出获取原生会话 ID，与新建会话二选一",
        stdoutBadgeEn: "Read the native session ID from structured output. Use instead of Create Session.",
      },
      {
        key: "sendMessage",
        titleZh: "发送消息",
        titleEn: "Send Message",
        tokens: [
          "{prompt}",
          "{session}",
          "{workspace}",
          "{model}",
          "{effort}",
        ],
      },
      {
        key: "stopExecution",
        titleZh: "中断当前执行",
        titleEn: "Abort Execution",
        tokens: ["{session}"],
      },
    ],
  },
];

function formatHarnessWebsiteLabel(url: string): string {
  return url
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

export function HarnessDetailView({
  harness,
}: {
  harness: HarnessConfigItem;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    defaultHarnessId,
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
    removeCustomHarness,
    setSelectedSettingsHarnessId,
    openExternalUrl,
  } = useShellStore();

  const [newModelId, setNewModelId] = useState("");
  const [newModelLabel, setNewModelLabel] = useState("");
  const [newModelVendor, setNewModelVendor] = useState("");
  const [customEffortDrafts, setCustomEffortDrafts] = useState<
    Record<string, string>
  >({});
  const [newSlashCmd, setNewSlashCmd] = useState("");
  const [newSlashLabel, setNewSlashLabel] = useState("");
  const [newSlashDesc, setNewSlashDesc] = useState("");
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [websiteHovered, setWebsiteHovered] = useState(false);

  const websiteUrl = harness.website?.trim() ?? "";
  const customDescription = harness.is_custom
    ? getHarnessDescription(harness.id, harness.description, locale).trim()
    : "";

  const canEnable = canBindSession(harness);
  const isDefaultHarness =
    Boolean(defaultHarnessId) &&
    harness.id === defaultHarnessId &&
    harness.enabled;
  const usesEffortTemplate = harnessTemplatesUseEffort(harness.cli_mappings);
  const presetEffortIdSet = new Set<string>(
    REASONING_LEVEL_PRESETS.map((item) => item.id)
  );

  const handleAddModel = () => {
    if (!newModelId.trim()) return;
    addHarnessModel(harness.id, newModelId, newModelLabel, newModelVendor);
    setNewModelId("");
    setNewModelLabel("");
    setNewModelVendor("");
  };

  const handleAddCustomEffort = (modelId: string) => {
    const raw = customEffortDrafts[modelId] ?? "";
    const token = sanitizeEffortToken(raw);
    if (!token) return;
    addHarnessModelCustomEffort(harness.id, modelId, token);
    setCustomEffortDrafts((prev) => ({ ...prev, [modelId]: "" }));
  };

  const handleAddSlashCommand = () => {
    if (!newSlashCmd.trim()) return;
    addHarnessSlashCommand(
      harness.id,
      newSlashCmd,
      newSlashLabel,
      newSlashDesc
    );
    setNewSlashCmd("");
    setNewSlashLabel("");
    setNewSlashDesc("");
  };

  const handleRefreshModels = () => {
    setRefreshingModels(true);
    void refreshHarnessModels(harness.id).finally(() => {
      setRefreshingModels(false);
    });
  };

  return (
    <div
      data-settings-harness-detail={harness.id}
      style={{ display: "flex", flexDirection: "column", gap: 14 }}
    >
      <SettingsDetailHeroCard
        icon={
          <SurfaceBox
            token={theme.pillControl}
            radius={12}
            style={{ width: 42, height: 42, flexShrink: 0 }}
            innerStyle={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <TerminalWindow
              size={20}
              weight="duotone"
              color={harness.enabled ? theme.textSecondary : theme.textMuted}
              aria-hidden="true"
            />
          </SurfaceBox>
        }
        title={harness.name}
        badges={
          <>
            <SettingsBadgePill height={22} fontSize={11.6}>
              {harness.vendor}
            </SettingsBadgePill>
            {harness.is_custom && (
              <SettingsBadgePill height={22} fontSize={11.6}>
                {t("自定义", "Custom")}
              </SettingsBadgePill>
            )}
          </>
        }
        description={
          !harness.is_custom && websiteUrl ? (
            <button
              type="button"
              data-harness-detail-website={harness.id}
              aria-label={t(
                `访问 ${harness.name} 官网`,
                `Visit ${harness.name} Website`
              )}
              onMouseEnter={() => setWebsiteHovered(true)}
              onMouseLeave={() => setWebsiteHovered(false)}
              onClick={() => openExternalUrl(websiteUrl)}
              style={{
                padding: 0,
                margin: 0,
                display: "inline-block",
                textAlign: "left",
                maxWidth: "100%",
                overflowWrap: "anywhere",
                fontSize: 12.2,
                lineHeight: 1.5,
                fontWeight: 660,
                color: websiteHovered ? theme.accentCoral : theme.textSecondary,
                cursor: "pointer",
              }}
            >
              <span>
                {t("访问官网", "Official Website")} ·{" "}
                {formatHarnessWebsiteLabel(websiteUrl)}
              </span>
              <ArrowUpRight
                size={12.5}
                weight="bold"
                aria-hidden="true"
                style={{
                  display: "inline-block",
                  verticalAlign: "-1.5px",
                  marginLeft: 4,
                }}
              />
            </button>
          ) : (
            customDescription || undefined
          )
        }
        actions={
          <>
            <Button
              data-refresh-harness-models="true"
              variant="ghost"
              size="sm"
              disabled={refreshingModels}
              icon={
                <ArrowClockwise
                  size={12.5}
                  weight="bold"
                  aria-hidden="true"
                />
              }
              onClick={handleRefreshModels}
            >
              {t("刷新模型", "Refresh Models")}
            </Button>

            {isDefaultHarness ? (
              <SurfaceBox
                token={theme.pillControl}
                radius={8}
                style={{ height: 28 }}
                innerStyle={{
                  padding: "0 10px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 12,
                  fontWeight: 700,
                  color: theme.textPrimary,
                  whiteSpace: "nowrap",
                }}
              >
                <CheckCircle
                  size={12.5}
                  weight="fill"
                  color={theme.accentCoral}
                  aria-hidden="true"
                />
                <span>{t("默认 Harness", "Default")}</span>
              </SurfaceBox>
            ) : (
              <Button
                data-set-default-harness="true"
                variant="ghost"
                size="sm"
                disabled={!harness.enabled || !canEnable}
                onClick={() => setDefaultHarnessId(harness.id)}
              >
                {t("设为默认", "Set Default")}
              </Button>
            )}

            {!canEnable && (
              <span role="status" style={{ fontSize: 12, color: theme.textSecondary }}>
                {t("请重新接入。需配置首轮发送或新建会话，续聊命令必须含 {session} 和 {prompt}。", "Reconnect this CLI. Configure first send or session creation and include {session} and {prompt} in subsequent sends.")}
              </span>
            )}
            <Switch
              data-toggle-harness-enabled="true"
              label={t("启用", "Enable")}
              aria-label={t(`启用 ${harness.name}`, `Enable ${harness.name}`)}
              checked={harness.enabled}
              disabled={!canEnable && !harness.enabled}
              onChange={() => toggleHarnessEnabled(harness.id)}
              style={{ padding: "0 4px" }}
            />

            {harness.is_custom && (
              <Button
                variant="danger"
                size="sm"
                icon={<Trash size={12.5} weight="bold" aria-hidden="true" />}
                onClick={() => {
                  removeCustomHarness(harness.id);
                  setSelectedSettingsHarnessId(null);
                }}
              >
                {t("移除", "Remove")}
              </Button>
            )}
          </>
        }
      />

      <SurfaceBox
        token={theme.inputWell}
        radius={15}
        innerStyle={{
          padding: "14px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 11,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Brain
            size={16}
            weight="duotone"
            color={theme.textSecondary}
            aria-hidden="true"
          />
          <div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 770,
                color: theme.textPrimary,
              }}
            >
              {t("模型与思考档位", "Models & Thinking Efforts")}
            </div>
            <div style={{ fontSize: 12, color: theme.textMuted, marginTop: 1 }}>
              {usesEffortTemplate
                ? t(
                    "按模型独立配置支持的思考档位；全部取消勾选表示该模型不支持思考，会话栏将自动隐藏档位菜单并在执行时剥离思考参数",
                    "Configure supported thinking effort tiers per model; uncheck all for non-thinking models to hide the selector and strip CLI effort flags"
                  )
                : t(
                    "当前 CLI 模板未引用 {effort} 占位符，会话栏已自动隐藏思考强度选择器；在下方动作模板中加入 {effort} 后即可按模型档位生效",
                    "Current CLI templates do not reference {effort}, so the chat effort selector is hidden; add {effort} to CLI mappings below to activate per-model tiers"
                  )}
            </div>
          </div>
        </div>

        <div
          role="list"
          aria-label={t(
            "模型与思考档位列表",
            "Models and thinking efforts list"
          )}
          data-settings-model-list="true"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {harness.models.length === 0 ? (
            <div
              style={{
                fontSize: 12,
                color: theme.textMuted,
                padding: "4px 2px",
              }}
            >
              {t(
                "尚未配置模型，可点击上方「刷新模型」或从下方手动添加",
                "No models configured yet. Click Refresh Models above or add one below."
              )}
            </div>
          ) : (
            harness.models.map((model) => {
              const configuredEfforts = resolveConfiguredModelEfforts(model);
              const effortSuffix = /(?:[\s:(_/-])(off|minimal|low|medium|high|xhigh|max)\)?$/i;
              const conflict = usesEffortTemplate && configuredEfforts.length > 0 &&
                (effortSuffix.test(model.id) || effortSuffix.test(model.label));
              const customEfforts = configuredEfforts.filter(
                (item) => !presetEffortIdSet.has(item as StandardReasoningEffortId)
              );
              const customDraft = customEffortDrafts[model.id] ?? "";
              const canAddCustom = Boolean(sanitizeEffortToken(customDraft));

              return (
                <SurfaceBox
                  key={model.id}
                  role="listitem"
                  data-settings-model-item={model.id}
                  token={theme.pillControl}
                  radius={11}
                  innerStyle={{
                    padding: "9px 11px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                        flex: 1,
                        flexWrap: "wrap",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12.8,
                          fontWeight: 740,
                          color: theme.textPrimary,
                        }}
                      >
                        {model.label}
                      </span>

                      <SurfaceBox
                        token={theme.inputWell}
                        radius={6}
                        style={{ height: 22, flexShrink: 0 }}
                        innerStyle={{
                          padding: "0 7px",
                          display: "inline-flex",
                          alignItems: "center",
                          fontSize: 12,
                          fontWeight: 680,
                          fontFamily: "var(--crabui-font-mono)",
                          color: theme.textSecondary,
                        }}
                      >
                        {model.id}
                      </SurfaceBox>

                      {model.vendor && (
                        <span
                          style={{
                            fontSize: 12,
                            color: theme.textMuted,
                          }}
                        >
                          {model.vendor}
                        </span>
                      )}

                      {configuredEfforts.length === 0 && (
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 680,
                            color: theme.textMuted,
                          }}
                        >
                          {model.efforts ? t("· 不支持思考", "· No Thinking") : t("· 未声明档位", "· Efforts unspecified")}
                        </span>
                      )}
                    </div>

                    <CircleButton
                      size={20}
                      title={t(
                        `移除模型 ${model.label}`,
                        `Remove model ${model.label}`
                      )}
                      aria-label={t(
                        `移除模型 ${model.label}`,
                        `Remove model ${model.label}`
                      )}
                      onClick={() => removeHarnessModel(harness.id, model.id)}
                      style={{ color: theme.textMuted, flexShrink: 0 }}
                    >
                      <X size={10.5} weight="bold" aria-hidden="true" />
                    </CircleButton>
                  </div>

                  {conflict && (
                    <div role="status" style={{ fontSize: 12, color: theme.textPrimary }}>
                      {t("模型名称可能已包含档位。独立档位请用基础模型名；若必须使用组合 ID，请取消勾选下方档位。", "The model name may include an effort. Use a base name or clear all levels for a combined ID.")}
                      {model.label !== model.id && (
                        <Button size="sm" variant="secondary" onClick={() => addHarnessModel(harness.id, model.id, model.id, model.vendor)}>
                          {t("用 ID 作为名称", "Use ID as name")}
                        </Button>
                      )}
                    </div>
                  )}

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      flexWrap: "wrap",
                    }}
                  >
                    {REASONING_LEVEL_PRESETS.map((preset) => {
                      const active = configuredEfforts.includes(preset.id);
                      const pText = getReasoningText(preset, locale);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          aria-pressed={active}
                          aria-label={t(
                            `${model.label} 思考档位 ${pText.label} (${preset.id})`,
                            `${model.label} effort ${pText.label} (${preset.id})`
                          )}
                          onClick={() =>
                            toggleHarnessModelEffort(
                              harness.id,
                              model.id,
                              preset.id
                            )
                          }
                          style={{ padding: 0, cursor: "pointer" }}
                        >
                          <Superellipse
                            radius={7}
                            fill={active ? theme.dangerSoftBg : "transparent"}
                            rim
                            rimColor={active ? theme.accentCoral : theme.divider}
                            style={{ height: 24 }}
                            innerStyle={{
                              padding: "0 8px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              fontSize: 12,
                              fontWeight: active ? 740 : 620,
                              color: active
                                ? theme.accentCoral
                                : theme.textSecondary,
                              whiteSpace: "nowrap",
                            }}
                          >
                            <span>{pText.label}</span>
                            <span
                              style={{
                                fontFamily: "var(--crabui-font-mono)",
                                fontSize: 12,
                                opacity: active ? 0.9 : 0.68,
                              }}
                            >
                              {preset.id}
                            </span>
                          </Superellipse>
                        </button>
                      );
                    })}

                    {customEfforts.map((customTok) => (
                      <button
                        key={customTok}
                        type="button"
                        aria-pressed={true}
                        aria-label={t(
                          `移除 ${model.label} 自定义思考档位 ${customTok}`,
                          `Remove custom effort ${customTok} from ${model.label}`
                        )}
                        onClick={() =>
                          toggleHarnessModelEffort(
                            harness.id,
                            model.id,
                            customTok
                          )
                        }
                        style={{ padding: 0, cursor: "pointer" }}
                      >
                        <Superellipse
                          radius={7}
                          fill={theme.dangerSoftBg}
                          rim
                          rimColor={theme.accentCoral}
                          style={{ height: 24 }}
                          innerStyle={{
                            padding: "0 7px 0 8px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            fontSize: 12,
                            fontWeight: 740,
                            fontFamily: "var(--crabui-font-mono)",
                            color: theme.accentCoral,
                            whiteSpace: "nowrap",
                          }}
                        >
                          <span>{customTok}</span>
                          <X size={9.5} weight="bold" aria-hidden="true" />
                        </Superellipse>
                      </button>
                    ))}

                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                    >
                      <TextField
                        aria-label={t(
                          `${model.label} 自定义思考档位`,
                          `${model.label} Custom Effort`
                        )}
                        radius={7}
                        height={24}
                        monospace
                        fontSize={12}
                        containerStyle={{ width: 126 }}
                        value={customDraft}
                        onChange={(e) =>
                          setCustomEffortDrafts((prev) => ({
                            ...prev,
                            [model.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            handleAddCustomEffort(model.id);
                          }
                        }}
                        placeholder={t("自定义档位...", "Custom...")}
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!canAddCustom}
                        aria-label={t(
                          `为 ${model.label} 添加自定义思考档位`,
                          `Add custom effort for ${model.label}`
                        )}
                        onClick={() => handleAddCustomEffort(model.id)}
                        style={{ height: 24 }}
                      >
                        <Plus size={11.5} weight="bold" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </SurfaceBox>
              );
            })
          )}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "156px 148px 1fr auto",
            gap: 7,
            alignItems: "center",
          }}
        >
          <TextField
            data-new-model-id="true"
            aria-label={t("新模型 ID", "New Model ID")}
            monospace
            fontSize={12}
            fontWeight={700}
            value={newModelId}
            onChange={(e) => setNewModelId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddModel();
            }}
            placeholder="provider/model-id"
          />

          <TextField
            data-new-model-label="true"
            aria-label={t("新模型显示名称", "New Model Name")}
            fontSize={12}
            value={newModelLabel}
            onChange={(e) => setNewModelLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddModel();
            }}
            placeholder={t("显示名称", "Display Name")}
          />

          <TextField
            data-new-model-vendor="true"
            aria-label={t("新模型提供方", "New Model Vendor")}
            fontSize={12}
            value={newModelVendor}
            onChange={(e) => setNewModelVendor(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddModel();
            }}
            placeholder={t("提供方（可选，回车添加）...", "Vendor (optional)...")}
          />

          <Button
            data-add-model-btn="true"
            variant="primary"
            size="sm"
            disabled={!newModelId.trim()}
            icon={<Plus size={12.5} weight="bold" aria-hidden="true" />}
            onClick={handleAddModel}
          >
            {t("添加模型", "Add Model")}
          </Button>
        </div>
      </SurfaceBox>

      <SurfaceBox
        token={theme.inputWell}
        radius={15}
        innerStyle={{
          padding: "14px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 11,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <TerminalWindow
              size={16}
              weight="duotone"
              color={theme.textSecondary}
              aria-hidden="true"
            />
            <div>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 770,
                  color: theme.textPrimary,
                }}
              >
                {t("通用命令接口映射", "Common CLI Mappings")}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: theme.textMuted,
                  marginTop: 1,
                }}
              >
                {t(
                  "将系统会话操作映射至命令行模板，运行时自动注入大括号上下文参数",
                  "Map universal session operations to CLI templates with runtime {variable} injection"
                )}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <TextField
              data-harness-binary-input="true"
              aria-label={t("CLI 可执行命令", "CLI Binary")}
              radius={8}
              height={28}
              monospace
              fontSize={12}
              fontWeight={700}
              containerStyle={{ width: 146 }}
              prefix={
                <span
                  aria-hidden="true"
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: theme.textMuted,
                    flexShrink: 0,
                  }}
                >
                  CLI
                </span>
              }
              value={harness.binary}
              onChange={(e) => updateHarnessBinary(harness.id, e.target.value)}
            />

            <Button
              data-reset-cli-mappings="true"
              variant="ghost"
              size="sm"
              icon={
                <ArrowCounterClockwise
                  size={12.5}
                  weight="bold"
                  aria-hidden="true"
                />
              }
              onClick={() => {
                void resetHarnessCliMappings(harness.id);
              }}
            >
              {t("清空命令", "Clear commands")}
            </Button>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 13 }}>
          {CLI_ACTION_GROUPS.map((grp, grpIdx) => (
            <div
              key={grp.id}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                paddingTop: grpIdx === 0 ? 0 : 11,
                borderTop:
                  grpIdx === 0 ? "none" : `1px solid ${theme.divider}`,
              }}
            >
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 760,
                  color: theme.textMuted,
                  letterSpacing: "0.02em",
                }}
              >
                {t(grp.groupZh, grp.groupEn)}
              </div>

              {grp.items.map((spec) => {
                const currentVal = harness.cli_mappings[spec.key];
                const fieldTitle = t(spec.titleZh, spec.titleEn);
                return (
                  <div
                    key={spec.key}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12.2,
                          fontWeight: 720,
                          color: theme.textPrimary,
                        }}
                      >
                        {fieldTitle}
                      </span>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                          flexWrap: "wrap",
                        }}
                      >
                        {spec.stdoutBadgeZh && (
                          <span
                            style={{ fontSize: 12, color: theme.textMuted }}
                          >
                            {t(spec.stdoutBadgeZh, spec.stdoutBadgeEn ?? "")}
                          </span>
                        )}
                        {spec.tokens.map((tok) => {
                          const present = currentVal.includes(tok);
                          return (
                            <button
                              key={tok}
                              type="button"
                              aria-label={t(
                                `在${fieldTitle}中插入 ${tok}`,
                                `Insert ${tok} into ${fieldTitle}`
                              )}
                              onClick={() => {
                                if (!currentVal.includes(tok)) {
                                  updateHarnessCliMapping(
                                    harness.id,
                                    spec.key,
                                    `${currentVal.trimEnd()} ${tok}`
                                  );
                                }
                              }}
                              style={{ padding: 0, cursor: "pointer" }}
                            >
                              <Superellipse
                                radius={5.5}
                                fill={present ? theme.hoverBg : "transparent"}
                                rim={!present}
                                rimColor={theme.divider}
                                style={{ height: 22 }}
                                innerStyle={{
                                  padding: "0 6px",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  fontSize: 12,
                                  fontWeight: present ? 700 : 600,
                                  fontFamily: "var(--crabui-font-mono)",
                                  color: present
                                    ? theme.textPrimary
                                    : theme.textMuted,
                                }}
                              >
                                {tok}
                              </Superellipse>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <TextField
                      data-cli-mapping-input={spec.key}
                      aria-label={fieldTitle}
                      height={31}
                      monospace
                      fontSize={12}
                      prefix={
                        <span
                          aria-hidden="true"
                          style={{
                            fontSize: 12,
                            fontWeight: 720,
                            fontFamily: "var(--crabui-font-mono)",
                            color: theme.textMuted,
                            flexShrink: 0,
                          }}
                        >
                          $
                        </span>
                      }
                      value={currentVal}
                      onChange={(e) =>
                        updateHarnessCliMapping(
                          harness.id,
                          spec.key,
                          e.target.value
                        )
                      }
                      onBlur={() => {
                        if (spec.key === "listModels") {
                          void refreshHarnessModels(harness.id);
                        }
                      }}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </SurfaceBox>

      <SurfaceBox
        token={theme.inputWell}
        radius={15}
        innerStyle={{
          padding: "14px 16px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Command
            size={16}
            weight="duotone"
            color={theme.textSecondary}
            aria-hidden="true"
          />
          <div>
            <div
              style={{
                fontSize: 13,
                fontWeight: 770,
                color: theme.textPrimary,
              }}
            >
              {t("专属斜杠命令", "Exclusive Slash Commands")}
            </div>
            <div style={{ fontSize: 12, color: theme.textMuted, marginTop: 1 }}>
              {t(
                "注册该引擎特有的斜杠命令，注册后可在「Agent 会话」输入框菜单中直接选用",
                "Register engine-specific slash commands for quick selection in the Agent Chat composer"
              )}
            </div>
          </div>
        </div>

        <div
          data-settings-slash-list="true"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {harness.slash_commands.map((cmd) => {
            const cmdText = getSlashCommandText(cmd, locale);
            return (
              <SurfaceBox
                key={cmd.id}
                data-settings-slash-item={cmd.command}
                token={theme.pillControl}
                radius={10}
                innerStyle={{
                  padding: "8px 10px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 9,
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  <SurfaceBox
                    token={theme.inputWell}
                    radius={6.5}
                    style={{ height: 24, flexShrink: 0 }}
                    innerStyle={{
                      padding: "0 8px",
                      display: "inline-flex",
                      alignItems: "center",
                      fontSize: 12,
                      fontWeight: 720,
                      fontFamily: "var(--crabui-font-mono)",
                      color: theme.textPrimary,
                    }}
                  >
                    {cmd.command}
                  </SurfaceBox>

                  <div
                    style={{
                      minWidth: 0,
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12.6,
                        fontWeight: 730,
                        color: theme.textPrimary,
                        flexShrink: 0,
                      }}
                    >
                      {cmdText.label}
                    </span>
                    <span
                      style={{
                        fontSize: 12,
                        color: theme.textSecondary,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {cmdText.description}
                    </span>
                  </div>
                </div>

                <CircleButton
                  size={20}
                  title={t(
                    `移除斜杠命令 ${cmd.command}`,
                    `Remove slash command ${cmd.command}`
                  )}
                  aria-label={t(
                    `移除斜杠命令 ${cmd.command}`,
                    `Remove slash command ${cmd.command}`
                  )}
                  onClick={() => removeHarnessSlashCommand(harness.id, cmd.id)}
                  style={{ color: theme.textMuted }}
                >
                  <X size={10.5} weight="bold" aria-hidden="true" />
                </CircleButton>
              </SurfaceBox>
            );
          })}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "120px 132px 1fr auto",
            gap: 7,
            alignItems: "center",
          }}
        >
          <TextField
            data-new-slash-cmd="true"
            aria-label={t("斜杠命令触发词", "Slash Command")}
            monospace
            fontSize={12}
            fontWeight={700}
            value={newSlashCmd}
            onChange={(e) => setNewSlashCmd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddSlashCommand();
            }}
            placeholder="/command"
          />

          <TextField
            data-new-slash-label="true"
            aria-label={t("斜杠命令名称", "Slash Command Title")}
            fontSize={12}
            value={newSlashLabel}
            onChange={(e) => setNewSlashLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddSlashCommand();
            }}
            placeholder={t("命令名称", "Title")}
          />

          <TextField
            data-new-slash-desc="true"
            aria-label={t("斜杠命令说明", "Slash Command Description")}
            fontSize={12}
            value={newSlashDesc}
            onChange={(e) => setNewSlashDesc(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleAddSlashCommand();
            }}
            placeholder={t(
              "功能说明（回车即可添加）...",
              "Brief description (press Enter to add)..."
            )}
          />

          <Button
            data-add-slash-btn="true"
            variant="primary"
            size="sm"
            disabled={!newSlashCmd.trim()}
            icon={<Plus size={12.5} weight="bold" aria-hidden="true" />}
            onClick={handleAddSlashCommand}
          >
            {t("注册", "Add")}
          </Button>
        </div>
      </SurfaceBox>
    </div>
  );
}
