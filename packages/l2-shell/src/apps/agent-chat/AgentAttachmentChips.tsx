import {
  Article,
  BezierCurve,
  BoundingBox,
  Cube,
  FilePdf,
  FilmSlate,
  PresentationChart,
  Quotes,
  Table,
  Timer,
  Waveform,
  X,
} from "@phosphor-icons/react";
import type {
  ChatPathAttachment,
  VibeCommentItem,
  VibeTargetKind,
} from "@crabui/shell-bridge";
import {
  CircleButton,
  FileKindIcon,
  SurfaceBox,
  useTheme,
} from "@crabui/ui";
import { useI18n } from "../../state/shellStore";

export function VibeTargetIcon({
  kind,
  size = 15,
}: {
  kind: VibeTargetKind;
  size?: number;
}) {
  const theme = useTheme();
  if (kind === "text") {
    return (
      <Quotes
        size={size}
        weight="duotone"
        color={theme.accentCoral}
        aria-hidden="true"
      />
    );
  }
  if (kind === "pdf-text") {
    return (
      <FilePdf size={size} weight="duotone" color="#DC2626" aria-hidden="true" />
    );
  }
  if (kind === "image-region" || kind === "dom-element") {
    return (
      <BoundingBox
        size={size}
        weight="duotone"
        color={theme.iconEmerald}
        aria-hidden="true"
      />
    );
  }
  if (kind === "doc-block") {
    return (
      <Article size={size} weight="duotone" color="#2563EB" aria-hidden="true" />
    );
  }
  if (kind === "slide-element") {
    return (
      <PresentationChart
        size={size}
        weight="duotone"
        color="#EA580C"
        aria-hidden="true"
      />
    );
  }
  if (kind === "sheet-cell") {
    return (
      <Table size={size} weight="duotone" color="#059669" aria-hidden="true" />
    );
  }
  if (kind === "canvas-node") {
    return (
      <BezierCurve
        size={size}
        weight="duotone"
        color="#0284C7"
        aria-hidden="true"
      />
    );
  }
  if (kind === "mesh-part" || kind === "rig-joint") {
    return (
      <Cube size={size} weight="duotone" color="#7C3AED" aria-hidden="true" />
    );
  }
  if (kind === "video-frame") {
    return (
      <FilmSlate
        size={size}
        weight="duotone"
        color="#E11D48"
        aria-hidden="true"
      />
    );
  }
  if (kind === "video-range" || kind === "anim-range") {
    return (
      <Timer size={size} weight="duotone" color="#E11D48" aria-hidden="true" />
    );
  }
  return (
    <Waveform size={size} weight="bold" color="#4F46E5" aria-hidden="true" />
  );
}

export function VibeCommentCardList({
  items,
  onRemove,
  inBubble = false,
}: {
  items: VibeCommentItem[];
  onRemove?: (id: string) => void;
  inBubble?: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  if (items.length === 0) return null;

  return (
    <div
      role="list"
      aria-label={t("Vibe 批注列表", "Vibe Annotations")}
      data-vibe-queue={!inBubble ? "true" : undefined}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 6,
        marginBottom: inBubble ? 8 : 0,
      }}
    >
      {items.map((item) => (
        <SurfaceBox
          key={item.id}
          role="listitem"
          token={inBubble ? theme.windowInnerSheet : theme.pillControl}
          radius={11}
          innerStyle={{
            padding: "7px 9px 7px 10px",
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              minWidth: 0,
              flex: 1,
            }}
          >
            <div style={{ marginTop: 2, flexShrink: 0 }}>
              <VibeTargetIcon kind={item.kind} size={14.5} />
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontWeight: 730,
                    color: theme.textPrimary,
                    fontFamily: "var(--crabui-font-mono)",
                    flexShrink: 0,
                  }}
                >
                  {item.source_label}
                </span>
                <span
                  style={{
                    color: theme.textMuted,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {item.target_summary}
                </span>
              </div>
              <div
                style={{
                  fontSize: 12,
                  fontWeight: 650,
                  color: theme.accentCoral,
                  marginTop: 1.5,
                  lineHeight: 1.4,
                }}
              >
                {t("批注：", "Note: ")}
                {item.comment}
              </div>
            </div>
          </div>

          {onRemove && (
            <CircleButton
              size={19}
              fill={theme.inputWell.fill}
              title={t("删除该批注", "Remove note")}
              aria-label={t(
                `删除批注 ${item.source_label}`,
                `Remove note ${item.source_label}`
              )}
              onClick={() => onRemove(item.id)}
              style={{ color: theme.textMuted, marginTop: 1 }}
            >
              <X size={10} weight="bold" aria-hidden="true" />
            </CircleButton>
          )}
        </SurfaceBox>
      ))}
    </div>
  );
}

export function PathAttachmentChipList({
  items,
  onRemove,
  inBubble = false,
}: {
  items: ChatPathAttachment[];
  onRemove?: (id: string) => void;
  inBubble?: boolean;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  if (items.length === 0) return null;

  return (
    <div
      role="list"
      aria-label={t("路径附件列表", "Attached Paths")}
      data-path-attachment-queue={!inBubble ? "true" : undefined}
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 6,
        marginBottom: inBubble ? 8 : 0,
      }}
    >
      {items.map((att) => (
        <SurfaceBox
          key={att.id}
          role="listitem"
          token={inBubble ? theme.windowInnerSheet : theme.pillControl}
          radius={9}
          title={att.path}
          style={{ height: 27, maxWidth: "100%" }}
          innerStyle={{
            padding: onRemove ? "0 6px 0 9px" : "0 10px",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            maxWidth: "100%",
          }}
        >
          <FileKindIcon
            kind={att.kind === "folder" ? "folder" : "doc"}
            size={14}
            folderColor={theme.textSecondary}
          />
          <span
            style={{
              fontSize: 12,
              fontWeight: 720,
              color: theme.textPrimary,
              whiteSpace: "nowrap",
            }}
          >
            {att.name}
          </span>
          <span
            style={{
              fontSize: 11.2,
              fontFamily: "var(--crabui-font-mono)",
              color: theme.textMuted,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              maxWidth: 196,
            }}
          >
            {att.path}
          </span>
          {onRemove && (
            <CircleButton
              size={17}
              fill={theme.inputWell.fill}
              title={t("移除该文件/目录", "Remove attachment")}
              aria-label={t(
                `移除附件 ${att.name}`,
                `Remove attachment ${att.name}`
              )}
              onClick={() => onRemove(att.id)}
              style={{ color: theme.textMuted, flexShrink: 0 }}
            >
              <X size={9.5} weight="bold" aria-hidden="true" />
            </CircleButton>
          )}
        </SurfaceBox>
      ))}
    </div>
  );
}
