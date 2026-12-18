import {
  isBridgeRequestFrame,
  isBridgeResponseFrame,
  parseBridgeFrame,
  type BridgeRequestFrame,
  type BridgeResponseFrame,
} from "./protocol";

export interface BridgeSocketAdapter {
  readonly isOpen: boolean;
  send(data: string, onFlushed?: () => void): void;
  close(code?: number, reason?: string): void;
}

export type ServerRpcHandler = (
  params: unknown,
  peer: ShellBridgePeer
) => unknown | Promise<unknown>;

export class ShellBridgePeer {
  private readonly socket: BridgeSocketAdapter;
  private readonly hub: ShellBridgeServerHub;
  private readonly pending = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
    }
  >();
  private seq = 1;

  constructor(socket: BridgeSocketAdapter, hub: ShellBridgeServerHub) {
    this.socket = socket;
    this.hub = hub;
  }

  get isOpen(): boolean {
    return this.socket.isOpen;
  }

  call<TResult = unknown>(method: string, params?: unknown): Promise<TResult> {
    if (!this.socket.isOpen) {
      return Promise.reject(new Error("Peer socket is not open"));
    }
    const id = `s_${this.seq++}`;
    const frame: BridgeRequestFrame = {
      jsonrpc: "2.0",
      id,
      dir: "l1ToL2",
      method,
      params,
    };
    return new Promise<TResult>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (val) => resolve(val as TResult),
        reject,
      });
      this.socket.send(JSON.stringify(frame));
    });
  }

  notify(method: string, params?: unknown): void {
    if (!this.socket.isOpen) return;
    const id = `n_${this.seq++}`;
    const frame: BridgeRequestFrame = {
      jsonrpc: "2.0",
      id,
      dir: "l1ToL2",
      method,
      params,
    };
    this.socket.send(JSON.stringify(frame));
  }

  handleRawMessage(raw: string): void {
    const frame = parseBridgeFrame(raw);
    if (!frame) return;

    if (isBridgeResponseFrame(frame)) {
      const hit = this.pending.get(frame.id);
      if (!hit) return;
      this.pending.delete(frame.id);
      if (frame.ok) {
        hit.resolve(frame.result);
      } else {
        const err = new Error(frame.error?.message ?? "L2 RPC error");
        err.name = frame.error?.code ?? "BridgeError";
        hit.reject(err);
      }
      return;
    }

    if (isBridgeRequestFrame(frame) && frame.dir === "l2ToL1") {
      void this.hub.dispatchFromPeer(this, frame);
    }
  }

  sendResponse(frame: BridgeResponseFrame, onFlushed?: () => void): void {
    if (!this.socket.isOpen) {
      onFlushed?.();
      return;
    }
    this.socket.send(JSON.stringify(frame), onFlushed);
  }

  handleClosed(): void {
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id);
      entry.reject(new Error("Peer disconnected"));
    }
  }

  close(code = 1000, reason = "server_shutdown"): void {
    this.socket.close(code, reason);
  }
}

export class ShellBridgeServerHub {
  private readonly handlers = new Map<string, ServerRpcHandler>();
  private readonly peers = new Set<ShellBridgePeer>();

  register(method: string, handler: ServerRpcHandler): void {
    this.handlers.set(method, handler);
  }

  attachPeer(socket: BridgeSocketAdapter): {
    peer: ShellBridgePeer;
    onMessage: (raw: string) => void;
    onClose: () => void;
  } {
    const peer = new ShellBridgePeer(socket, this);
    this.peers.add(peer);
    return {
      peer,
      onMessage: (raw: string) => peer.handleRawMessage(raw),
      onClose: () => {
        this.peers.delete(peer);
        peer.handleClosed();
      },
    };
  }

  broadcast(method: string, params?: unknown): void {
    for (const peer of this.peers) {
      peer.notify(method, params);
    }
  }

  hasActivePeer(): boolean {
    for (const peer of this.peers) {
      if (peer.isOpen) return true;
    }
    return false;
  }

  callActivePeer<TResult = unknown>(
    method: string,
    params?: unknown
  ): Promise<TResult> {
    let target: ShellBridgePeer | null = null;
    for (const peer of this.peers) {
      if (peer.isOpen) {
        target = peer;
      }
    }
    if (!target) {
      const err = new Error("No active L2 Shell connection");
      err.name = "ShellDisconnected";
      return Promise.reject(err);
    }
    return target.call<TResult>(method, params);
  }

  closeAll(): void {
    for (const peer of this.peers) {
      peer.close(1001, "server_shutdown");
    }
    this.peers.clear();
  }

  async dispatchFromPeer(
    peer: ShellBridgePeer,
    frame: BridgeRequestFrame
  ): Promise<void> {
    const handler = this.handlers.get(frame.method);
    if (!handler) {
      peer.sendResponse({
        jsonrpc: "2.0",
        id: frame.id,
        ok: false,
        error: {
          code: "MethodNotFound",
          message: `Unknown ShellBridge method: ${frame.method}`,
        },
      });
      return;
    }

    try {
      const result = await handler(frame.params, peer);
      peer.sendResponse({
        jsonrpc: "2.0",
        id: frame.id,
        ok: true,
        result,
      });
    } catch (error) {
      peer.sendResponse({
        jsonrpc: "2.0",
        id: frame.id,
        ok: false,
        error: {
          code: error instanceof Error && error.name ? error.name : "InternalError",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}
