import { useCallback, useRef, useState } from "react";
import type { AppId } from "@crabui/ui";
import type { SystemNotificationRecord } from "@crabui/shell-bridge";

export interface ToastOptions {
  tone?: "info" | "success" | "warning" | "error";
  durationMs?: number;
  action?: "chat" | "restart";
  permissionAppId?: AppId;
  notificationId?: string;
  key?: string;
}

export interface SystemToastItem extends ToastOptions {
  id: string;
  title: string;
  detail?: string;
}

export function useSystemToasts() {
  const [systemToasts, setSystemToasts] = useState<SystemToastItem[]>([]);
  const seq = useRef(0);
  const seen = useRef(new Set<string>());
  const dismissSystemToast = useCallback((id: string) => {
    setSystemToasts(items => items.filter(item => item.id !== id));
  }, []);
  const pushSystemToast = useCallback((title: string, detail?: string, options: ToastOptions = {}) => {
    const key = options.key ?? JSON.stringify([options.notificationId, options.permissionAppId, options.action, title, detail]);
    const item = { ...options, title, detail, key, id: "toast-" + ++seq.current };
    setSystemToasts(items => [item, ...items.filter(t => t.key !== key).slice(0, 2)]);
  }, []);
  const pushStatusNotice = useCallback((text: string) => pushSystemToast(text), [pushSystemToast]);
  const notify = useCallback((record: SystemNotificationRecord) => {
    if (record.read || seen.current.has(record.id)) return;
    seen.current.add(record.id);
    if (seen.current.size > 1000) seen.current.delete(seen.current.values().next().value!);
    pushSystemToast(record.title, record.detail, { notificationId: record.id, durationMs: 5200 });
  }, [pushSystemToast]);
  return { systemToasts, dismissSystemToast, pushSystemToast, pushStatusNotice, notify };
}
