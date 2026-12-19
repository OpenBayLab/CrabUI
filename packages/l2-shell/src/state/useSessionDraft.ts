import { useCallback, useRef, useState, type SetStateAction } from "react";
import type { ChatPathAttachment, VibeCommentItem } from "@crabui/shell-bridge";

interface Draft {
  text: string;
  paths: ChatPathAttachment[];
  notes: VibeCommentItem[];
  request?: string;
}

const empty: Draft = { text: "", paths: [], notes: [] };

export function useSessionDraft(sessionId: string | null, workspace: string, harness: string) {
  const [generation, setGeneration] = useState(0);
  const [entries, setEntries] = useState<Record<string, Draft>>({});
  const aliases = useRef(new Map<string, string>());
  const consumed = useRef(new WeakSet<Draft>());
  const key = sessionId ? aliases.current.get(sessionId) ?? sessionId : JSON.stringify([generation, workspace, harness]);
  const current = useRef(key);
  current.current = key;
  const draft = entries[key] ?? empty;
  const update = useCallback((mutate: (value: Draft) => Draft) => {
    setEntries(prev => ({ ...prev, [key]: mutate(prev[key] ?? empty) }));
  }, [key]);
  const setPaths = useCallback((value: SetStateAction<ChatPathAttachment[]>) =>
    update(d => ({ ...d, request: undefined, paths: typeof value === "function" ? value(d.paths) : value })), [update]);
  const setNotes = useCallback((value: SetStateAction<VibeCommentItem[]>) =>
    update(d => ({ ...d, request: undefined, notes: typeof value === "function" ? value(d.notes) : value })), [update]);
  const setText = useCallback((value: SetStateAction<string>) =>
    update(d => ({ ...d, request: undefined, text: typeof value === "function" ? value(d.text) : value })), [update]);

  const newDraft = useCallback(() => setGeneration(n => n + 1), []);
  const claim = useCallback(() => {
    if (consumed.current.has(draft)) return;
    consumed.current.add(draft);
    const request = draft.request ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
    update(() => empty);
    return {
      request, key,
      bind(id: string) {
        aliases.current.set(id, key);
        if (current.current !== key) return false;
        newDraft();
        return true;
      },
      recover() {
        update(next => next.text || next.notes.length || next.paths.length
          ? { text: [draft.text, next.text].filter(Boolean).join("\n"),
              notes: [...draft.notes, ...next.notes], paths: [...draft.paths, ...next.paths] }
          : { ...draft, request });
      },
    };
  }, [draft, key, update, newDraft]);

  return { draft, setPaths, setNotes, setText, claim, newDraft };
}
