import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowUpRight,
  CheckCircle,
  FolderOpen,
  Prohibit,
} from "@phosphor-icons/react";
import DOMPurify from "dompurify";
import type { ChatSessionRecord } from "@crabui/shell-bridge";
import {
  Button,
  EASE_FLUID_CSS,
  FileKindIcon,
  Superellipse,
  SurfaceBox,
  formatShortClockOrRelative,
  useTheme,
} from "@crabui/ui";
import { useI18n, useShellStore } from "../../state/shellStore";
import {
  PathAttachmentChipList,
  VibeCommentCardList,
} from "./AgentAttachmentChips";
import { MessageTimelineRail } from "./MessageTimelineRail";
import { messageMarkdown } from "./messageMarkdown";

const FORBIDDEN_MARKDOWN_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "img",
  "video",
  "audio",
  "source",
  "link",
  "meta",
];

const FORBIDDEN_MARKDOWN_ATTRS = [
  "onerror",
  "onload",
  "onclick",
  "onmouseover",
  "onmouseenter",
  "onfocus",
];

function renderSafeMarkdownHtml(markdown: string): string {
  const rawHtml = messageMarkdown.render(markdown);
  return DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: FORBIDDEN_MARKDOWN_TAGS,
    FORBID_ATTR: FORBIDDEN_MARKDOWN_ATTRS,
  });
}

function SanitizedMarkdownBody({ content }: { content: string }) {
  const safeHtml = useMemo(() => renderSafeMarkdownHtml(content), [content]);

  return (
    <div
      className="crabui-markdown"
      data-selectable="true"
      onClick={(e) => {
        const anchor = (e.target as HTMLElement).closest("a");
        if (anchor) {
          e.preventDefault();
        }
      }}
      dangerouslySetInnerHTML={{ __html: safeHtml }}
    />
  );
}

const USER_MSG_SPRING =
  "linear(0, 0.2047, 0.4341, 0.6485, 0.8254, 0.9561, 1.0416, 1.0882, 1.105, 1.1014, 1.0858, 1.0651, 1.0438, 1.0251, 1.0104, 1.0001, 0.9938, 0.9908, 0.9901, 0.991, 0.9928, 0.9948, 0.9967, 0.9983, 1)";
const AGENT_MSG_SPRING =
  "linear(0, 0.1055, 0.2668, 0.4402, 0.6003, 0.7344, 0.8389, 0.915, 0.9666, 0.9989, 1.0167, 1.0246, 1.0261, 1.0239, 1.02, 1.0155, 1.0112, 1.0076, 1.0047, 1.0026, 1)";

export function AgentMessageStream({
  session,
  currentHarnessName,
}: {
  session: ChatSessionRecord;
  currentHarnessName: string;
}) {
  const theme = useTheme();
  const { locale, t } = useI18n();
  const { openArtifactInView } = useShellStore();
  const isRunning = Boolean(session.running);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const msgNodeRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollRafRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const [activeTimelineIdx, setActiveTimelineIdx] = useState(0);
  const [flashedMsgId, setFlashedMsgId] = useState<string | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      setViewportHeight(el.clientHeight);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const prevSessionRef = useRef<{
    id: string | null;
    count: number;
    lastContentLen: number;
    running: boolean;
  }>({
    id: session.id,
    count: session.messages.length,
    lastContentLen:
      session.messages[session.messages.length - 1]?.content.length ?? 0,
    running: isRunning,
  });

  const syncActiveTimelineIndex = useCallback(() => {
    const el = scrollRef.current;
    if (!el || session.messages.length === 0) return;
    if (
      el.scrollHeight - el.clientHeight > 8 &&
      el.scrollTop + el.clientHeight >= el.scrollHeight - 18
    ) {
      setActiveTimelineIdx(session.messages.length - 1);
      return;
    }
    const anchorY = el.scrollTop + el.clientHeight * 0.32;
    let bestIdx = 0;
    for (let i = 0; i < session.messages.length; i += 1) {
      const node = msgNodeRefs.current[session.messages[i].id];
      if (!node) continue;
      if (node.offsetTop <= anchorY) {
        bestIdx = i;
      } else {
        break;
      }
    }
    setActiveTimelineIdx(bestIdx);
  }, [session.messages]);

  const handleStreamScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      syncActiveTimelineIndex();
    });
  }, [syncActiveTimelineIndex]);

  useEffect(
    () => () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    },
    []
  );

  const jumpToMessageIndex = useCallback(
    (index: number, immediate = false) => {
      const targetMsg = session.messages[index];
      const el = scrollRef.current;
      if (!targetMsg || !el) return;
      const node = msgNodeRefs.current[targetMsg.id];
      if (!node) return;
      setActiveTimelineIdx(index);
      el.scrollTo({
        top: Math.max(0, node.offsetTop - 16),
        behavior: immediate ? "auto" : "smooth",
      });
      if (!immediate) {
        setFlashedMsgId(targetMsg.id);
        if (flashTimerRef.current !== null) {
          window.clearTimeout(flashTimerRef.current);
        }
        flashTimerRef.current = window.setTimeout(() => {
          flashTimerRef.current = null;
          setFlashedMsgId(null);
        }, 560);
      }
    },
    [session.messages]
  );

  const lastMessage = session.messages[session.messages.length - 1];
  const lastContentLen = lastMessage?.content.length ?? 0;

  useEffect(() => {
    const el = scrollRef.current;
    const prev = prevSessionRef.current;
    const curId = session.id;
    const curCount = session.messages.length;
    if (el) {
      if (prev.id !== curId) {
        el.scrollTop = el.scrollHeight;
        setActiveTimelineIdx(Math.max(0, curCount - 1));
      } else if (
        curCount > prev.count ||
        lastContentLen !== prev.lastContentLen ||
        (!prev.running && isRunning)
      ) {
        el.scrollTop = el.scrollHeight;
        setActiveTimelineIdx(Math.max(0, curCount - 1));
      }
    }
    prevSessionRef.current = {
      id: curId,
      count: curCount,
      lastContentLen,
      running: isRunning,
    };
  }, [isRunning, lastContentLen, session.id, session.messages.length]);

  const artifactCardToken = theme.isDarkText
    ? theme.pillControl
    : theme.inputWell;

  const showPendingDots =
    isRunning &&
    (!lastMessage ||
      lastMessage.role === "user" ||
      lastMessage.content.length === 0);

  return (
    <div
      style={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        display: "flex",
        overflow: "hidden",
      }}
    >
      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        aria-label={t("会话消息流", "Session Message Stream")}
        onScroll={handleStreamScroll}
        style={{
          flex: 1,
          padding: "20px 34px 14px 22px",
          display: "flex",
          flexDirection: "column",
          gap: 15,
          overflowY: "auto",
        }}
      >
        {session.messages.map((msg) => {
          const timeText = formatShortClockOrRelative(msg.timestamp, locale);
          const isFlashed = flashedMsgId === msg.id;

          if (msg.role === "user") {
            return (
              <article
                key={msg.id}
                ref={(node) => {
                  msgNodeRefs.current[msg.id] = node as HTMLDivElement | null;
                }}
                aria-label={t("用户提问", "User Message")}
                data-chat-message="user"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                  gap: 5,
                  transformOrigin: "right bottom",
                  animation: isFlashed
                    ? `crabui-msg-jump-flash 420ms ${EASE_FLUID_CSS}`
                    : `crabui-msg-user-launch 460ms ${USER_MSG_SPRING} both, crabui-msg-fade-in 120ms ease-out both`,
                }}
              >
                <span
                  data-message-time={msg.id}
                  style={{
                    fontSize: 12,
                    fontWeight: 560,
                    color: theme.textMuted,
                    paddingRight: 4,
                  }}
                >
                  {timeText}
                </span>
                <SurfaceBox
                  token={theme.userBubble}
                  radius={theme.radii.bubble}
                  style={{ maxWidth: "86%" }}
                  innerStyle={{
                    padding: "11px 16px",
                    fontSize: 13.5,
                    lineHeight: 1.65,
                    color: theme.userBubbleText,
                    fontWeight: 560,
                  }}
                >
                  {msg.path_attachments && msg.path_attachments.length > 0 && (
                    <PathAttachmentChipList
                      items={msg.path_attachments}
                      inBubble
                    />
                  )}
                  {msg.vibe_comments && msg.vibe_comments.length > 0 && (
                    <VibeCommentCardList items={msg.vibe_comments} inBubble />
                  )}
                  {msg.content && (
                    <div
                      data-selectable="true"
                      style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
                    >
                      {msg.content}
                    </div>
                  )}
                </SurfaceBox>
              </article>
            );
          }

          const hasBody =
            msg.content.length > 0 ||
            (msg.artifacts && msg.artifacts.length > 0) ||
            msg.aborted || msg.failure;
          if (!hasBody && isRunning) {
            return null;
          }

          return (
            <article
              key={msg.id}
              ref={(node) => {
                msgNodeRefs.current[msg.id] = node as HTMLDivElement | null;
              }}
              aria-label={t(
                `${msg.harness_name ?? currentHarnessName} 回复`,
                `${msg.harness_name ?? currentHarnessName} Reply`
              )}
              data-chat-message="agent"
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 8,
                transformOrigin: "left top",
                animation: isFlashed
                  ? `crabui-msg-jump-flash 420ms ${EASE_FLUID_CSS}`
                  : `crabui-msg-agent-launch 440ms ${AGENT_MSG_SPRING} both, crabui-msg-fade-in 140ms ease-out both`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  paddingLeft: 4,
                  flexWrap: "wrap",
                }}
              >
                {msg.aborted || msg.failure ? (
                  <Prohibit
                    size={14}
                    weight="bold"
                    color={theme.accentCoral}
                    aria-hidden="true"
                  />
                ) : (
                  <CheckCircle
                    size={14}
                    weight="fill"
                    color={theme.textMuted}
                    aria-hidden="true"
                  />
                )}
                <span
                  style={{
                    fontSize: 12.5,
                    fontWeight: 680,
                    color: theme.textSecondary,
                  }}
                >
                  {msg.harness_name ?? currentHarnessName}
                </span>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 560,
                    color: theme.textMuted,
                  }}
                >
                  {msg.meta_badge ? `· ${msg.meta_badge} · ` : "· "}
                  <span data-message-time={msg.id}>{timeText}</span>
                </span>
                {(msg.aborted || msg.failure) && (
                  <SurfaceBox
                    token={theme.dangerAction}
                    radius={6}
                    style={{ height: 20 }}
                    innerStyle={{
                      padding: "0 7px",
                      display: "inline-flex",
                      alignItems: "center",
                      fontSize: 11,
                      fontWeight: 740,
                      color: theme.accentCoral,
                    }}
                  >
                    {msg.aborted ? t("已中断", "Aborted") : t("执行失败", "Failed")}
                  </SurfaceBox>
                )}
              </div>

              <SurfaceBox
                token={theme.agentBubble}
                radius={theme.radii.largeCard}
                style={{ width: "100%", maxWidth: "98%" }}
                innerStyle={{
                  padding: "16px 18px",
                  fontSize: 13.5,
                  lineHeight: 1.68,
                  color: theme.textPrimary,
                  display: "flex",
                  flexDirection: "column",
                  gap: 11,
                }}
              >
                {msg.failure ? (
                  <div role="alert" style={{ color: theme.dangerText }}>{msg.failure}</div>
                ) : msg.content ? (
                  <SanitizedMarkdownBody content={msg.content} />
                ) : msg.aborted ? (
                  <div style={{ color: theme.textMuted, fontSize: 12.8 }}>
                    {t("该轮执行已手动停止。", "Execution was stopped.")}
                  </div>
                ) : null}

                {msg.artifacts && msg.artifacts.length > 0 && (
                  <div
                    role="list"
                    aria-label={t("交付物列表", "Delivered Artifacts")}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      marginTop: 1,
                    }}
                  >
                    {msg.artifacts.map((art) => (
                      <SurfaceBox
                        key={`${msg.id}-${art.path}`}
                        role="listitem"
                        token={artifactCardToken}
                        radius={12}
                        innerStyle={{
                          padding: "8px 10px 8px 11px",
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
                          }}
                        >
                          <Superellipse
                            radius={8}
                            fill={theme.isDarkText ? "#EEF2F9" : "#242A36"}
                            style={{
                              width: 30,
                              height: 30,
                              flexShrink: 0,
                            }}
                            innerStyle={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <FileKindIcon kind={art.kind} size={16} />
                          </Superellipse>

                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                fontSize: 12.5,
                                fontWeight: 720,
                                color: theme.textPrimary,
                                lineHeight: 1.3,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {art.name}
                            </div>
                            <div
                              style={{
                                fontSize: 12,
                                color: theme.textMuted,
                                lineHeight: 1.3,
                                marginTop: 1,
                                fontFamily: "var(--crabui-font-mono)",
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {art.dir_label}
                            </div>
                          </div>
                        </div>

                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            flexShrink: 0,
                          }}
                        >
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={
                              <ArrowUpRight
                                size={12.5}
                                weight="bold"
                                aria-hidden="true"
                              />
                            }
                            onClick={() => openArtifactInView(art, "file")}
                            style={{ height: 27 }}
                          >
                            {t("右侧打开", "Open Right")}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={
                              <FolderOpen
                                size={12.5}
                                weight="duotone"
                                aria-hidden="true"
                              />
                            }
                            onClick={() => openArtifactInView(art, "folder")}
                            style={{ height: 27 }}
                          >
                            {t("所在目录", "Open Folder")}
                          </Button>
                        </div>
                      </SurfaceBox>
                    ))}
                  </div>
                )}
              </SurfaceBox>
            </article>
          );
        })}

        {showPendingDots && (
          <div
            data-chat-thinking="true"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "4px 6px",
              animation: `crabui-msg-agent-launch 360ms ${AGENT_MSG_SPRING} both, crabui-msg-fade-in 140ms ease-out both`,
            }}
          >
            <span
              style={{
                fontSize: 12.2,
                fontWeight: 620,
                color: theme.textMuted,
              }}
            >
              {currentHarnessName}
            </span>
            <div
              aria-hidden="true"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3.5,
              }}
            >
              {[0, 1, 2].map((idx) => (
                <span
                  key={idx}
                  style={{
                    width: 4.5,
                    height: 4.5,
                    borderRadius: "50%",
                    background: theme.textMuted,
                    animation: `crabui-thinking-dot 1.05s ${idx * 130}ms ease-in-out infinite`,
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <MessageTimelineRail
        messages={session.messages}
        activeIdx={activeTimelineIdx}
        viewportHeight={viewportHeight}
        currentHarnessName={currentHarnessName}
        onSelectIndex={jumpToMessageIndex}
      />
    </div>
  );
}
