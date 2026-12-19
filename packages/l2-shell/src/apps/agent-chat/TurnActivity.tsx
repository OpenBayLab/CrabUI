import { useEffect, useState } from "react";
import { CaretRight, Lightning, X } from "@phosphor-icons/react";
import type { ChatSessionRecord, ExecutionEvent, SessionMessageRecord } from "@crabui/shell-bridge";
import { useTheme } from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";

const actionStyle = {
  background: "transparent", color: "inherit", padding: 3, border: 0, cursor: "pointer",
  display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, flexShrink: 0,
} as const;

export function PendingMessages({ session }: { session: ChatSessionRecord }) {
  const { queueAction } = useShellStore();
  const theme = useTheme();
  const { t } = useI18n();
  if (session.queue_error) return <div role="alert" style={{ padding: 12, color: theme.dangerText }}>
    {t("无法读取待发队列，已保留原文件。", "The message queue could not be read. The original file was preserved.")}
  </div>;
  if (!session.queue?.length) return null;
  const bound = Boolean(session.external_session_id);
  return (
    <section aria-label={t("待发送消息", "Queued messages")} style={{
      padding: "6px 20px", fontSize: 12, maxHeight: 135, overflow: "auto", color: theme.textSecondary,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {session.queue_paused ? t("队列已暂停", "Queue paused") : t("待发送", "Queued")} · {session.queue.length}
        {bound && session.queue_paused && !session.running && (
          <button style={actionStyle} onClick={() => void queueAction(session.id, "resume")}>{t("继续发送", "Resume")}</button>
        )}
      </div>
      {session.queue.map(item => (
        <div key={item.id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <span title={item.content} style={{ flex: 1, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
            {item.content || item.vibe_comments?.[0]?.comment}
          </span>
          {bound && (
            <button style={actionStyle} title={t("中断当前执行并发送", "Interrupt and send")} onClick={() => void queueAction(session.id, "sendNow", item.id)}>
              <Lightning />{t("立即发送", "Send now")}
            </button>
          )}
          <button style={actionStyle} aria-label={t("撤回待发送消息", "Remove queued message")} onClick={() => void queueAction(session.id, "remove", item.id)}><X /></button>
        </div>
      ))}
    </section>
  );
}

function clock(ms: number) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}

export const agentMessageWidth = { width: "100%", maxWidth: "98%", minWidth: 0 } as const;

export function TurnActivity({ sessionId, message, active }: {
  sessionId: string; message: SessionMessageRecord; active: boolean;
}) {
  const { loadExecution } = useShellStore();
  const theme = useTheme();
  const { t } = useI18n();
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<ExecutionEvent[]>([]);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  useEffect(() => {
    if (!open) return;
    let ignore = false;
    void loadExecution(sessionId, message.id).then(events => {
      if (!ignore) setHistory(events);
    }).catch(() => undefined);
    return () => { ignore = true; };
  }, [active, sessionId, message.id, loadExecution, open, active && now]);
  if (!active && message.duration_ms === undefined) return null;
  const labels = {
    running: t("运行中", "Working"), thinking: t("思考中", "Thinking"), writing: t("正在回复", "Writing"),
    tool: t("调用工具", "Using tool"), tool_done: t("工具已返回", "Tool finished"),
    completed: t("已完成", "Completed"), aborted: t("已中断", "Stopped"), failed: t("执行失败", "Failed"),
  };
  const event = message.progress;
  const elapsed = message.duration_ms ?? Math.max(now - Date.parse(message.timestamp), event?.elapsed_ms ?? 0);
  const rows: ExecutionEvent[] = [];
  for (const row of history) {
    const prev = rows.at(-1);
    if (row.kind === "writing" && prev?.kind === row.kind) prev.text = (prev.text ?? "") + (row.text ?? "");
    else rows.push({ ...row });
  }
  return (
    <div style={{ fontSize: 12, color: theme.textSecondary, ...agentMessageWidth, fontVariantNumeric: "tabular-nums" }}>
      <button style={actionStyle} aria-expanded={open} onClick={() => setOpen(!open)} data-turn-duration={elapsed}>
        <CaretRight style={{ transform: open ? "rotate(90deg)" : undefined }} />
        {active ? labels[event?.kind ?? "running"] : t("耗时", "Duration")}
        {active && event?.kind === "tool" && event.text} · {clock(elapsed)}
      </button>
      {open && <div data-execution-history style={{ width: "100%", boxSizing: "border-box", maxHeight: 240, overflow: "auto", padding: "6px 12px", lineHeight: 1.7 }}>
        {rows.map((row, index) => <div key={index} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {clock(row.elapsed_ms)} · {labels[row.kind]} {row.text}
        </div>)}
      </div>}
    </div>
  );
}
