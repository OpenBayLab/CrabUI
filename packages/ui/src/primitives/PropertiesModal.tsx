import React from "react";
import { useTheme } from "../theme/themeTokens";
import { Button } from "./Button";
import { ModalDialog } from "./ModalDialog";
import { SurfaceBox } from "./Superellipse";

export function PropertiesModal({
  title,
  name,
  subtitle,
  icon,
  rows,
  openLabel = "打开",
  okLabel = "确定",
  closeLabel = "关闭",
  onOpen,
  onClose,
}: {
  title: string;
  name: string;
  subtitle: string;
  icon: React.ReactNode;
  rows: Array<{ label: string; value: string; mono?: boolean }>;
  openLabel?: string;
  okLabel?: string;
  closeLabel?: string;
  onOpen?: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();

  return (
    <ModalDialog
      role="dialog"
      title={title}
      closeLabel={closeLabel}
      width={356}
      zIndex={9450}
      onClose={onClose}
      footer={
        <>
          {onOpen && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onOpen();
                onClose();
              }}
            >
              {openLabel}
            </Button>
          )}
          <Button
            data-autofocus="true"
            variant="primary"
            size="sm"
            onClick={onClose}
          >
            {okLabel}
          </Button>
        </>
      }
    >
      <div
        data-selectable="true"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          paddingBottom: 12,
          marginBottom: 12,
          borderBottom: `1px solid ${theme.divider}`,
          userSelect: "text",
        }}
      >
        {icon}
        <div style={{ minWidth: 0 }}>
          <div
            data-selectable="true"
            style={{
              fontSize: 14,
              fontWeight: 760,
              color: theme.textPrimary,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              userSelect: "text",
              cursor: "text",
            }}
          >
            {name}
          </div>
          <div
            data-selectable="true"
            style={{
              fontSize: 12,
              color: theme.textMuted,
              marginTop: 2,
              userSelect: "text",
              cursor: "text",
            }}
          >
            {subtitle}
          </div>
        </div>
      </div>

      <SurfaceBox
        token={theme.inputWell}
        radius={12}
        innerStyle={{
          padding: "11px 13px",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          fontSize: 12,
        }}
      >
        {rows.map((row) => (
          <div
            key={row.label}
            data-selectable="true"
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              userSelect: "text",
            }}
          >
            <span
              data-selectable="true"
              style={{
                color: theme.textMuted,
                flexShrink: 0,
                userSelect: "text",
              }}
            >
              {row.label}
            </span>
            <span
              data-selectable="true"
              style={{
                color: theme.textPrimary,
                fontWeight: 620,
                textAlign: "right",
                wordBreak: "break-all",
                userSelect: "text",
                cursor: "text",
                fontFamily: row.mono
                  ? "var(--crabui-font-mono)"
                  : "inherit",
              }}
            >
              {row.value}
            </span>
          </div>
        ))}
      </SurfaceBox>
    </ModalDialog>
  );
}
