import { ShellBridgeClient } from "@crabui/shell-bridge";

declare global {
  interface Window {
    __CRABUI_BOOT_TOKEN__?: string;
  }
}

export function createBrowserShellBridge(options: {
  onConnected: (info: { isReconnect: boolean }) => void;
  onDisconnected?: () => void;
}): ShellBridgeClient {
  const token = window.__CRABUI_BOOT_TOKEN__ ?? "";
  const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${wsProto}//${window.location.host}/ws/bridge?token=${encodeURIComponent(token)}`;
  return new ShellBridgeClient({
    url,
    onConnected: options.onConnected,
    onDisconnected: options.onDisconnected,
  });
}
