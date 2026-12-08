export interface MementoLike {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

export interface OfflineSnapshot<T> {
  data: T;
  updatedAt: number;
}

const STORAGE_KEY = "engineeringWorkbench.offlineSnapshots.v1";
const MAX_SNAPSHOTS = 50;

export function formatSnapshotAge(updatedAt: number, now = Date.now()): string {
  const diffMs = Math.max(0, now - updatedAt);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

/**
 * Persists last-known snapshots of Jira issues, Bitbucket PRs, and Bamboo builds
 * so VPN drops or transient server outages degrade into a labeled Offline (Cached)
 * sidebar state instead of blanking out the views.
 */
export class OfflineSnapshotStore {
  private readonly memory = new Map<string, OfflineSnapshot<unknown>>();
  private readonly storage?: MementoLike;
  private readonly maxEntries: number;

  constructor(storage?: MementoLike, maxEntries = MAX_SNAPSHOTS) {
    this.storage = storage;
    this.maxEntries = maxEntries;
    const saved = storage?.get<Record<string, OfflineSnapshot<unknown>>>(STORAGE_KEY);
    if (saved && typeof saved === "object") {
      for (const [k, v] of Object.entries(saved)) {
        if (v && typeof v.updatedAt === "number" && "data" in v) {
          this.memory.set(k, v);
        }
      }
    }
  }

  get<T>(key: string): OfflineSnapshot<T> | undefined {
    return this.memory.get(key) as OfflineSnapshot<T> | undefined;
  }

  set<T>(key: string, data: T): OfflineSnapshot<T> {
    const snapshot: OfflineSnapshot<T> = { data, updatedAt: Date.now() };
    this.memory.delete(key);
    this.memory.set(key, snapshot);

    while (this.memory.size > this.maxEntries) {
      const oldestKey = this.memory.keys().next().value;
      if (oldestKey === undefined) break;
      this.memory.delete(oldestKey);
    }

    if (this.storage) {
      const serialized: Record<string, OfflineSnapshot<unknown>> = {};
      for (const [k, v] of this.memory.entries()) {
        serialized[k] = v;
      }
      void this.storage.update(STORAGE_KEY, serialized);
    }
    return snapshot;
  }
}
