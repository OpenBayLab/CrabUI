import { canBindSession } from "@crabui/shell-bridge";
import { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle,
  Copy,
  MagicWand,
  Plus,
  TerminalWindow,
  X,
} from "@phosphor-icons/react";
import {
  Button,
  SurfaceBox,
  TextField,
  getHarnessDescription,
  solidRim,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";
import { HarnessDetailView } from "./HarnessDetailView";
import {
  SettingsBadgePill,
  SettingsEntityListRow,
  SettingsRowCard,
} from "./SettingsPrimitives";
import {
  buildHarnessAutoSetupPrompt,
  copyTextToClipboard,
} from "./harnessSetupPrompt";

export function HarnessSettingsPanel() {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const {
    dataRoot,
    onboardingStage,
    harnesses,
    defaultHarnessId,
    registerCustomHarness,
    selectedSettingsHarnessId,
    setSelectedSettingsHarnessId,
    pushStatusNotice,
  } = useShellStore();

  const [showRegisterForm, setShowRegisterForm] = useState(false);
  const [newHarnessName, setNewHarnessName] = useState("");
  const [newHarnessBinary, setNewHarnessBinary] = useState("");
  const [newHarnessVendor, setNewHarnessVendor] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const copyResetTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    },
    []
  );

  const activeCfgHarness = selectedSettingsHarnessId
    ? harnesses.find((h) => h.id === selectedSettingsHarnessId) ?? null
    : null;

  if (activeCfgHarness) {
    return <HarnessDetailView harness={activeCfgHarness} />;
  }

  const handleConfirmRegisterHarness = () => {
    const createdId = registerCustomHarness(
      newHarnessName,
      newHarnessBinary,
      newHarnessVendor
    );
    if (!createdId) return;
    setSelectedSettingsHarnessId(createdId);
    setShowRegisterForm(false);
    setNewHarnessName("");
    setNewHarnessBinary("");
    setNewHarnessVendor("");
  };

  const handleCopySetupPrompt = async () => {
    const promptText = buildHarnessAutoSetupPrompt({ dataRoot, locale });
    const ok = await copyTextToClipboard(promptText);
    if (!ok) {
      pushStatusNotice(
        t(
          "复制提示词失败，请检查剪贴板访问权限",
          "Failed to copy prompt — check clipboard permissions"
        )
      );
      return;
    }
    setCopiedPrompt(true);
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      copyResetTimerRef.current = null;
      setCopiedPrompt(false);
    }, 2200);
    pushStatusNotice(
      t(
        "已复制 Harness 自动配置提示词，粘贴发送给你的本地 Agent 即可自动写入配置",
        "Copied Harness auto-setup prompt — paste and send it to your local Agent"
      )
    );
  };

  return (
    <div
      data-settings-harness-list="true"
      style={{ display: "flex", flexDirection: "column", gap: 12 }}
    >
      <div data-harness-setup-card="true" style={{ borderRadius: 16 }}>
      <SettingsRowCard
        padding="12px 15px"
        icon={
          <SurfaceBox
            token={theme.pillControl}
            radius={10}
            style={{ width: 34, height: 34, flexShrink: 0 }}
            innerStyle={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <MagicWand
              size={16}
              weight="duotone"
              color={theme.accentCoral}
              aria-hidden="true"
            />
          </SurfaceBox>
        }
        title={t("Agent 自动配置接入", "Agent Auto-Setup")}
        description={t(
          "复制提示词发送给正在使用的本地 Agent，即可自动写入 harnesses.yaml 并实时热加载生效",
          "Copy the setup prompt and send it to your local Agent to update harnesses.yaml with live hot-reload"
        )}
        control={
          <Button
            data-copy-harness-setup-prompt="true"
            variant={onboardingStage === "done" ? "secondary" : "primary"}
            size="sm"
            icon={
              copiedPrompt ? (
                <Check
                  size={12.5}
                  weight="bold"
                  color={theme.accentCoral}
                  aria-hidden="true"
                />
              ) : (
                <Copy size={12.5} weight="bold" aria-hidden="true" />
              )
            }
            onClick={() => {
              void handleCopySetupPrompt();
            }}
          >
            {copiedPrompt
              ? t("已复制提示词", "Prompt Copied")
              : t("复制配置提示词", "Copy Setup Prompt")}
          </Button>
        }
      />
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontSize: 12.2, color: theme.textSecondary }}>
          {t("手动配置", "Manual setup")}
        </span>

        <Button
          data-open-register-harness="true"
          variant={showRegisterForm ? "secondary" : "primary"}
          size="sm"
          icon={
            showRegisterForm ? (
              <X size={12.5} weight="bold" aria-hidden="true" />
            ) : (
              <Plus size={12.5} weight="bold" aria-hidden="true" />
            )
          }
          onClick={() => setShowRegisterForm((v) => !v)}
        >
          {showRegisterForm
            ? t("收起", "Cancel")
            : t("接入新 Harness", "Add Harness")}
        </Button>
      </div>

      {showRegisterForm && (
        <SurfaceBox
          token={{
            fill: theme.inputWell.fill,
            rimStops: solidRim(theme.accentCoral),
            rimWidth: 1.3,
          }}
          radius={14}
          innerStyle={{
            padding: "13px 16px",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              fontSize: 12.2,
              fontWeight: 740,
              color: theme.textPrimary,
            }}
          >
            {t(
              "填写可执行程序后，在详情页配置发送命令",
              "Enter the executable, then configure the send command"
            )}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1.1fr 1fr 1fr auto",
              gap: 8,
              alignItems: "center",
            }}
          >
            <TextField
              data-register-harness-name="true"
              aria-label={t("新 Harness 名称", "New Harness Display Name")}
              value={newHarnessName}
              onChange={(e) => setNewHarnessName(e.target.value)}
              placeholder={t(
                "名称（如 Aider）",
                "Display Name (e.g. Aider)"
              )}
            />

            <TextField
              data-register-harness-binary="true"
              aria-label={t("新 Harness 可执行命令", "New Harness CLI Binary")}
              monospace
              value={newHarnessBinary}
              onChange={(e) => setNewHarnessBinary(e.target.value)}
              placeholder={t(
                "可执行命令（如 aider）",
                "CLI Binary (e.g. aider)"
              )}
            />

            <TextField
              data-register-harness-vendor="true"
              aria-label={t("新 Harness 提供方", "New Harness Vendor")}
              value={newHarnessVendor}
              onChange={(e) => setNewHarnessVendor(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleConfirmRegisterHarness();
              }}
              placeholder={t("提供方（可选）", "Vendor (optional)")}
            />

            <Button
              data-confirm-register-harness="true"
              variant="primary"
              size="sm"
              disabled={!newHarnessName.trim() || !newHarnessBinary.trim()}
              onClick={handleConfirmRegisterHarness}
            >
              {t("确认接入", "Register")}
            </Button>
          </div>
        </SurfaceBox>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
        {harnesses.map((h) => {
          const isDefault =
            Boolean(defaultHarnessId) &&
            h.id === defaultHarnessId &&
            h.enabled;
          const customDesc = h.is_custom
            ? getHarnessDescription(h.id, h.description, locale).trim()
            : "";
          const subtitleText = customDesc
            ? `${h.vendor} · ${customDesc}`
            : h.vendor;

          return (
            <SettingsEntityListRow
              key={h.id}
              dataAttr="data-settings-harness-row"
              dataVal={h.id}
              ariaLabel={h.name}
              dimmed={!h.enabled}
              onClick={() => setSelectedSettingsHarnessId(h.id)}
              icon={
                <SurfaceBox
                  token={theme.pillControl}
                  radius={11}
                  style={{ width: 38, height: 38, flexShrink: 0 }}
                  innerStyle={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <TerminalWindow
                    size={18}
                    weight="duotone"
                    color={h.enabled ? theme.textSecondary : theme.textMuted}
                    aria-hidden="true"
                  />
                </SurfaceBox>
              }
              title={h.name}
              badges={
                <>
                  {h.binary && <SettingsBadgePill monospace>{h.binary}</SettingsBadgePill>}
                  {isDefault && (
                    <SettingsBadgePill
                      fontWeight={700}
                      color={theme.textPrimary}
                      icon={
                        <CheckCircle
                          size={10.5}
                          weight="fill"
                          color={theme.accentCoral}
                          aria-hidden="true"
                        />
                      }
                    >
                      {t("默认", "Default")}
                    </SettingsBadgePill>
                  )}
                  {!h.enabled && (
                    <SettingsBadgePill color={theme.textMuted}>
                      {h.cli_mappings.sendMessage && !canBindSession(h) ? t("需重新接入", "Reconnect required") : t("已停用", "Disabled")}
                    </SettingsBadgePill>
                  )}
                  {h.is_custom && (
                    <SettingsBadgePill>
                      {t("自定义", "Custom")}
                    </SettingsBadgePill>
                  )}

                </>
              }
              subtitle={subtitleText}
            />
          );
        })}
      </div>
    </div>
  );
}
