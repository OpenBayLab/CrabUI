import path from "node:path";

export class KeyedSerialQueue {
  private readonly tails = new Map<string, Promise<unknown>>();

  run<T>(resourcePath: string, task: () => Promise<T>): Promise<T> {
    const key = path.resolve(resourcePath);
    const prev = this.tails.get(key) ?? Promise.resolve();

    const current = prev
      .catch(() => undefined)
      .then(() => task());

    const cleanup = () => {
      if (this.tails.get(key) === tracked) {
        this.tails.delete(key);
      }
    };
    const tracked = current.then(cleanup, cleanup);

    this.tails.set(key, tracked);
    return current;
  }

  get busy() {
    return this.tails.size > 0;
  }

  async flushAll(): Promise<void> {
    while (this.tails.size > 0) {
      const pending = Array.from(this.tails.values());
      await Promise.allSettled(pending);
    }
  }
}
