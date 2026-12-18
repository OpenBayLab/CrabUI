import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTheme } from "../theme/themeTokens";

export function useInlineRename(
  onCommitRename: (id: string, draft: string) => void
) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>("");

  const beginRename = useCallback((id: string, initialValue: string) => {
    setRenamingId(id);
    setRenameDraft(initialValue);
  }, []);

  const commitRename = useCallback(() => {
    if (renamingId !== null) {
      const targetId = renamingId;
      const targetDraft = renameDraft;
      setRenamingId(null);
      onCommitRename(targetId, targetDraft);
    }
  }, [onCommitRename, renameDraft, renamingId]);

  const cancelRename = useCallback(() => {
    setRenamingId(null);
  }, []);

  return {
    renamingId,
    renameDraft,
    setRenameDraft,
    beginRename,
    commitRename,
    cancelRename,
  };
}

export function InlineRenameInput({
  value,
  ariaLabel = "重命名输入框",
  onChange,
  onCommit,
  onCancel,
  fill,
  style,
}: {
  value: string;
  ariaLabel?: string;
  onChange: (nextValue: string) => void;
  onCommit: () => void;
  onCancel: () => void;
  fill?: string;
  style?: React.CSSProperties;
}) {
  const theme = useTheme();
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Enter 或 Escape 卸载输入框时会同步触发 blur，必须用单次门闩防止重复提交或取消后误提交
  const settledRef = useRef(false);

  useEffect(() => {
    settledRef.current = false;
    if (inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, []);

  const handleCommitOnce = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onCommit();
  };

  const handleCancelOnce = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onCancel();
  };

  return (
    <input
      ref={inputRef}
      type="text"
      aria-label={ariaLabel}
      value={value}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={handleCommitOnce}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          handleCommitOnce();
        } else if (e.key === "Escape") {
          e.preventDefault();
          handleCancelOnce();
        }
      }}
      style={{
        color: theme.textPrimary,
        background: fill ?? theme.inputWell.fill,
        border: `1px solid ${theme.accentCoral}`,
        padding: "2px 6px",
        ...style,
      }}
    />
  );
}
