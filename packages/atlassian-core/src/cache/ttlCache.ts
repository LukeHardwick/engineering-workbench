interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Lightweight in-memory TTL cache with in-flight request deduplication.
 * Prevents redundant API calls when multiple VS Code views/hovers query the same resource.
 */
export class TtlCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly maxEntries: number;
  private generation = 0;

  constructor(maxEntries = 250) {
    this.maxEntries = maxEntries;
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      return undefined;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  async getOrLoad<T>(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      throw new Error("Request aborted");
    }

    const cached = this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }

    let promise = this.inflight.get(key) as Promise<T> | undefined;
    if (!promise) {
      const startGen = this.generation;
      const created = loader()
        .then((value) => {
          if (this.generation === startGen) {
            this.set(key, value, ttlMs);
          }
          return value;
        })
        .finally(() => {
          if (this.inflight.get(key) === created) {
            this.inflight.delete(key);
          }
        });

      this.inflight.set(key, created);
      promise = created;
    }

    if (!signal) {
      return promise;
    }

    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error("Request aborted"));
        return;
      }
      const onAbort = () => reject(new Error("Request aborted"));
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (val) => {
          signal.removeEventListener("abort", onAbort);
          resolve(val);
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });
  }

  invalidate(key: string): void {
    this.generation += 1;
    this.store.delete(key);
    this.inflight.delete(key);
  }

  invalidatePrefix(prefix: string): void {
    this.generation += 1;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
      }
    }
    for (const key of this.inflight.keys()) {
      if (key.startsWith(prefix)) {
        this.inflight.delete(key);
      }
    }
  }

  clear(): void {
    this.generation += 1;
    this.store.clear();
    this.inflight.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
