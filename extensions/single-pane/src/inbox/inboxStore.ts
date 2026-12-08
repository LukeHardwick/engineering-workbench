import {
  ACTIONABLE_INBOX_GROUPS,
  applyTriage,
  baselineTriageState,
  deriveInbox,
  emptyTriageState,
  isAuthError,
  pruneTriageState,
  type BambooBuildSummary,
  type BitbucketPullRequest,
  type InboxItem,
  type InboxSource,
  type InboxTriageState,
  type JiraIssue,
  type TriagedInboxItem,
} from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { readSettings, type ProviderBundle } from "../config/settings.js";

const STATE_KEY = "engineeringWorkbench.inbox.triageState";
const INBOX_JQL = "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC";
const MAX_BACKOFF_MS = 10 * 60_000;
const DEMO_USERNAME = "morgan";

type Service = "Jira" | "Bitbucket" | "Bamboo";

interface SourceSnapshot {
  toReview?: BitbucketPullRequest[];
  myPrs?: BitbucketPullRequest[];
  myIssues?: JiraIssue[];
  builds?: BambooBuildSummary[];
}

export interface InboxSnapshot {
  loaded: boolean;
  loading: boolean;
  visible: TriagedInboxItem[];
  hiddenCount: number;
  unreadActionable: number;
  errors: { service: Service; message: string }[];
  lastLoadedAt?: number;
}

function allFulfilled(...results: PromiseSettledResult<unknown>[]): boolean {
  return results.every((r) => r.status === "fulfilled");
}

function pollIntervalMs(): number {
  const seconds = vscode.workspace.getConfiguration("engineeringWorkbench").get<number>("inbox.pollIntervalSeconds", 120);
  return seconds <= 0 ? 0 : Math.max(30, seconds) * 1000;
}

/**
 * Single source of truth for the "Needs Attention" inbox: one shared poll timer
 * (paused while the window is unfocused, exponential backoff on errors), last-known
 * data per source when a server is unreachable, and persisted seen/snooze/done state.
 */
export class InboxStore implements vscode.Disposable {
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.onDidChangeEmitter.event;

  private bundle: ProviderBundle;
  private sources: SourceSnapshot = {};
  private items: InboxItem[] = [];
  private errors: InboxSnapshot["errors"] = [];
  private state: InboxTriageState;
  private loaded = false;
  private inFlight: Promise<void> | undefined;
  private abort: AbortController | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private snoozeTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;
  private consecutiveFailures = 0;
  private lastLoadedAt: number | undefined;
  private stale = false;
  private generation = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    bundle: ProviderBundle,
    private readonly memento: vscode.Memento,
    private readonly onAuthExpired: (service: Service) => void,
  ) {
    this.bundle = bundle;
    this.state = { ...emptyTriageState(), ...memento.get<InboxTriageState>(STATE_KEY) };
    this.disposables.push(
      vscode.window.onDidChangeWindowState((s) => {
        if (!this.disposed && s.focused && this.stale) {
          void this.load();
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!this.disposed && e.affectsConfiguration("engineeringWorkbench.inbox.pollIntervalSeconds")) {
          this.schedule();
        }
      }),
    );
  }

  start(): void {
    void this.load();
  }

  updateBundle(bundle: ProviderBundle): void {
    this.bundle = bundle;
    this.sources = {};
    this.loaded = false;
    void this.load({ restart: true });
  }

  /** Manual refresh: bypasses provider caches. */
  refresh(): Promise<void> {
    this.bundle.jira.invalidateCache();
    this.bundle.bitbucket.invalidateCache();
    this.bundle.bamboo.invalidateCache();
    return this.reload();
  }

  /**
   * Restarts a load without invalidating provider caches. Use after the caller has
   * already invalidated them, so in-flight requests shared with the sidebar trees are reused.
   */
  reload(): Promise<void> {
    return this.load({ restart: true });
  }

  snapshot(): InboxSnapshot {
    const { visible, hiddenCount } = applyTriage(this.items, this.state, Date.now());
    return {
      loaded: this.loaded,
      loading: this.inFlight !== undefined,
      visible,
      hiddenCount,
      unreadActionable: visible.filter((v) => v.unread && ACTIONABLE_INBOX_GROUPS.has(v.item.group)).length,
      errors: this.errors,
      lastLoadedAt: this.lastLoadedAt,
    };
  }

  getItem(id: string): InboxItem | undefined {
    return this.items.find((i) => i.id === id);
  }

  markSeen(id: string): void {
    const item = this.getItem(id);
    if (!item || this.state.seen[id] === item.version) return;
    this.state.seen[id] = item.version;
    this.persistAndNotify();
  }

  markAllRead(): void {
    for (const item of this.items) this.state.seen[item.id] = item.version;
    this.persistAndNotify();
  }

  markDone(id: string): void {
    const item = this.getItem(id);
    if (!item) return;
    this.state.done[id] = item.version;
    this.state.seen[id] = item.version;
    this.persistAndNotify();
  }

  snooze(id: string, until: number): void {
    const item = this.getItem(id);
    if (!item) return;
    this.state.snoozed[id] = { until, version: item.version };
    this.state.seen[id] = item.version;
    this.persistAndNotify();
  }

  restoreHidden(): void {
    this.state.done = {};
    this.state.snoozed = {};
    this.persistAndNotify();
  }

  private me(): string | undefined {
    if (this.bundle.mode === "demo") return DEMO_USERNAME;
    return readSettings().bitbucketUsername || undefined;
  }

  private load(opts: { restart?: boolean } = {}): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (opts.restart) {
      this.abort?.abort();
      this.inFlight = undefined;
    }
    if (this.inFlight) return this.inFlight;
    const gen = ++this.generation;
    const abort = new AbortController();
    this.abort = abort;
    this.stale = false;
    const run = this.fetchAll(gen, abort.signal).finally(() => {
      if (gen === this.generation && !this.disposed) {
        this.inFlight = undefined;
        this.schedule();
        this.onDidChangeEmitter.fire();
      }
    });
    this.inFlight = run;
    this.onDidChangeEmitter.fire();
    return run;
  }

  private async fetchAll(gen: number, signal: AbortSignal): Promise<void> {
    const { bitbucket, jira, bamboo } = this.bundle;
    const pinnedPlans = readSettings().bambooPinnedPlans;
    const [toReview, myPrs, myIssues, builds] = await Promise.allSettled([
      bitbucket.listPullRequestsToReview(signal),
      bitbucket.listMyOpenPullRequests(signal),
      jira.listMyIssues(INBOX_JQL, signal),
      bamboo.listRecentBuilds(pinnedPlans.length > 0 ? pinnedPlans : undefined, 50, signal),
    ]);
    if (gen !== this.generation || signal.aborted) return;

    const errors: InboxSnapshot["errors"] = [];
    const succeeded = new Set<InboxSource>();
    if (allFulfilled(toReview, myPrs)) succeeded.add("bitbucket");
    if (allFulfilled(myIssues)) succeeded.add("jira");
    if (allFulfilled(builds)) succeeded.add("bamboo");
    const take = <T>(service: Service, res: PromiseSettledResult<T>, prev: T | undefined): T | undefined => {
      if (res.status === "fulfilled") return res.value;
      if (isAuthError(res.reason)) this.onAuthExpired(service);
      const message = res.reason instanceof Error ? res.reason.message : String(res.reason);
      if (!errors.some((e) => e.service === service)) errors.push({ service, message });
      return prev; // keep last-known data rather than blanking the inbox
    };
    this.sources = {
      toReview: take("Bitbucket", toReview, this.sources.toReview),
      myPrs: take("Bitbucket", myPrs, this.sources.myPrs),
      myIssues: take("Jira", myIssues, this.sources.myIssues),
      builds: take("Bamboo", builds, this.sources.builds),
    };
    this.errors = errors;
    this.items = deriveInbox({ me: this.me(), ...this.sources });
    this.loaded = true;
    this.lastLoadedAt = Date.now();

    // Per-source handling: one unreachable service must not stall the others.
    if (succeeded.size > 0) {
      this.consecutiveFailures = 0;
      // First load of each source: treat what's already there as read so the badge starts meaningful.
      this.state = baselineTriageState(this.state, this.items, succeeded);
      this.state = pruneTriageState(this.state, this.items, Date.now(), succeeded);
      void this.memento.update(STATE_KEY, this.state);
    } else {
      this.consecutiveFailures++;
    }
    this.scheduleSnoozeWake();
  }

  /**
   * Fires a change event when the earliest snooze expires, so snoozed items reappear
   * on time even with polling off or the window unfocused (applyTriage re-checks expiry).
   */
  private scheduleSnoozeWake(): void {
    if (this.snoozeTimer) clearTimeout(this.snoozeTimer);
    this.snoozeTimer = undefined;
    if (this.disposed) return;
    const now = Date.now();
    const next = Math.min(
      ...Object.values(this.state.snoozed)
        .map((s) => s.until)
        .filter((t) => t > now),
    );
    if (!Number.isFinite(next)) return;
    // setTimeout overflows above ~24.8 days; re-arm in steps.
    const delay = Math.min(next - now + 50, 2 ** 31 - 1);
    this.snoozeTimer = setTimeout(() => {
      this.snoozeTimer = undefined;
      if (this.disposed) return;
      this.onDidChangeEmitter.fire();
      this.scheduleSnoozeWake();
    }, delay);
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.disposed) return;
    const base = pollIntervalMs();
    if (base === 0) return;
    const delay = Math.min(base * 2 ** this.consecutiveFailures, Math.max(base, MAX_BACKOFF_MS));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (vscode.window.state.focused) {
        void this.load();
      } else {
        this.stale = true; // refresh as soon as the window regains focus
      }
    }, delay);
  }

  private persistAndNotify(): void {
    void this.memento.update(STATE_KEY, this.state);
    this.scheduleSnoozeWake();
    this.onDidChangeEmitter.fire();
  }

  dispose(): void {
    // Bump the generation so an in-flight load's `finally` can't re-arm the poll timer.
    this.disposed = true;
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    if (this.snoozeTimer) clearTimeout(this.snoozeTimer);
    this.timer = undefined;
    this.snoozeTimer = undefined;
    this.abort?.abort();
    this.onDidChangeEmitter.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
