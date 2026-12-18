import {
  computeReconnectDelayMs,
  isBridgeRequestFrame,
  isBridgeResponseFrame,
  parseBridgeFrame,
  type BridgeRequestFrame,
  type BridgeResponseFrame,
} from "./protocol";

export type BridgeInboundHandler = (
  params: unknown
) => unknown | Promise<unknown>;

export interface ShellBridgeClientOptions {
  url: string;
  onConnected?: (info: { isReconnect: boolean }) => void;
  onDisconnected?: () => void;
  createWebSocket?: (url: string) => WebSocket;
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  frame: BridgeRequestFrame;
  sent: boolean;
}

export class ShellBridgeClient {
  private readonly url: string;
  private readonly onConnected?: (info: { isReconnect: boolean }) => void;
  private readonly onDisconnected?: () => void;
  private readonly createWebSocket: (url: string) => WebSocket;
  private readonly handlers = new Map<string, Set<BridgeInboundHandler>>();
  private readonly pending = new Map<string, PendingCall>();

  private ws: WebSocket | null = null;
  private seq = 1;
  private closedExplicitly = false;
  private hasConnectedOnce = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ShellBridgeClientOptions) {
    this.url = options.url;
    this.onConnected = options.onConnected;
    this.onDisconnected = options.onDisconnected;
    this.createWebSocket =
      options.createWebSocket ?? ((targetUrl) => new WebSocket(targetUrl));
  }

  connect(): void {
    this.closedExplicitly = false;
    this.openSocket();
  }

  close(): void {
    this.closedExplicitly = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const active = this.ws;
    this.ws = null;
    if (active && active.readyState <= 1) {
      active.close(1000, "client_closed");
    }
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error("ShellBridge closed"));
    }
  }

  on(method: string, handler: BridgeInboundHandler): () => void {
    let bucket = this.handlers.get(method);
    if (!bucket) {
      bucket = new Set();
      this.handlers.set(method, bucket);
    }
    bucket.add(handler);
    return () => {
      bucket?.delete(handler);
      if (bucket && bucket.size === 0) {
        this.handlers.delete(method);
      }
    };
  }

  call<TResult = unknown>(method: string, params?: unknown): Promise<TResult> {
    if (this.closedExplicitly) {
      return Promise.reject(new Error("ShellBridge is closed"));
    }
    const id = `c_${this.seq++}`;
    const frame: BridgeRequestFrame = {
      jsonrpc: "2.0",
      id,
      dir: "l2ToL1",
      method,
      params,
    };

    return new Promise<TResult>((resolve, reject) => {
      const socketOpen = this.ws !== null && this.ws.readyState === 1;
      this.pending.set(id, {
        resolve: (val) => resolve(val as TResult),
        reject,
        frame,
        sent: socketOpen,
      });
      if (socketOpen && this.ws) {
        this.ws.send(JSON.stringify(frame));
      }
    });
  }

  private openSocket(): void {
    if (this.closedExplicitly) return;
    const socket = this.createWebSocket(this.url);
    this.ws = socket;

    socket.addEventListener("open", () => {
      if (this.ws !== socket) return;
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.reconnectAttempt = 0;

      for (const entry of this.pending.values()) {
        if (!entry.sent) {
          entry.sent = true;
          socket.send(JSON.stringify(entry.frame));
        }
      }

      this.onConnected?.({ isReconnect });
    });

    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      const frame = parseBridgeFrame(event.data);
      if (!frame) return;

      if (isBridgeResponseFrame(frame)) {
        const hit = this.pending.get(frame.id);
        if (!hit) return;
        this.pending.delete(frame.id);
        if (frame.ok) {
          hit.resolve(frame.result);
        } else {
          const err = new Error(frame.error?.message ?? "Bridge RPC failed");
          err.name = frame.error?.code ?? "BridgeError";
          hit.reject(err);
        }
        return;
      }

      if (isBridgeRequestFrame(frame) && frame.dir === "l1ToL2") {
        void this.dispatchInbound(socket, frame);
      }
    });

    socket.addEventListener("close", () => {
      if (this.ws !== socket) return;
      this.ws = null;

      for (const [id, entry] of this.pending.entries()) {
        if (entry.sent) {
          this.pending.delete(id);
          entry.reject(new Error("ShellBridge connection dropped"));
        }
      }

      this.onDisconnected?.();
      if (!this.closedExplicitly) {
        const delay = computeReconnectDelayMs(this.reconnectAttempt++);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.openSocket();
        }, delay);
      }
    });
  }

  private async dispatchInbound(
    socket: WebSocket,
    frame: BridgeRequestFrame
  ): Promise<void> {
    const bucket = this.handlers.get(frame.method);
    if (!bucket || bucket.size === 0) {
      const res: BridgeResponseFrame = {
        jsonrpc: "2.0",
        id: frame.id,
        ok: true,
        result: null,
      };
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(res));
      }
      return;
    }

    try {
      let lastResult: unknown = null;
      for (const handler of bucket) {
        lastResult = await handler(frame.params);
      }
      const res: BridgeResponseFrame = {
        jsonrpc: "2.0",
        id: frame.id,
        ok: true,
        result: lastResult,
      };
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(res));
      }
    } catch (error) {
      const res: BridgeResponseFrame = {
        jsonrpc: "2.0",
        id: frame.id,
        ok: false,
        error: {
          code: error instanceof Error && error.name ? error.name : "InternalError",
          message: error instanceof Error ? error.message : String(error),
        },
      };
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(res));
      }
    }
  }
}
