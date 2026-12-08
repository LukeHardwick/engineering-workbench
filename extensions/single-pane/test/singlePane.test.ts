import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { JiraIssue } from "@team-ext/atlassian-core";
import {
  BITBUCKET_DIFF_SCHEME,
  parseBitbucketVirtualUriParts,
} from "../src/core/bitbucketUri.js";
import { buildJiraHierarchy } from "../src/core/jiraHierarchy.js";
import {
  formatSnapshotAge,
  OfflineSnapshotStore,
  type MementoLike,
} from "../src/core/offlineStore.js";
import {
  buildAutoPrDescription,
  findRepoPrTemplate,
  getRememberedReviewers,
  parseReviewerList,
  saveRememberedReviewers,
} from "../src/git/prErgonomics.js";

function createMemoryMemento(): MementoLike {
  const map = new Map<string, unknown>();
  return {
    get<T>(key: string): T | undefined {
      return map.get(key) as T | undefined;
    },
    async update(key: string, value: unknown): Promise<void> {
      map.set(key, value);
    },
  };
}

function makeIssue(overrides: Partial<JiraIssue> & { key: string }): JiraIssue {
  return {
    summary: `Summary for ${overrides.key}`,
    description: "",
    status: "In Progress",
    statusCategory: "inprogress",
    priority: "Medium",
    issueType: "Story",
    labels: [],
    updated: "2026-12-06T12:00:00Z",
    browseUrl: `https://jira.internal.example/browse/${overrides.key}`,
    ...overrides,
  };
}

test("OfflineSnapshotStore persists, reloads, and enforces maxEntries eviction", () => {
  const storage = createMemoryMemento();
  const store = new OfflineSnapshotStore(storage, 2);

  store.set("jira:live:a", ["SIM-1"]);
  store.set("jira:live:b", ["SIM-2"]);
  store.set("jira:live:c", ["SIM-3"]);

  // Oldest entry ("a") evicted
  assert.equal(store.get("jira:live:a"), undefined);
  assert.deepEqual(store.get<string[]>("jira:live:b")?.data, ["SIM-2"]);
  assert.deepEqual(store.get<string[]>("jira:live:c")?.data, ["SIM-3"]);

  // Rehydrating from Memento restores persisted snapshots
  const reloaded = new OfflineSnapshotStore(storage, 2);
  assert.deepEqual(reloaded.get<string[]>("jira:live:c")?.data, ["SIM-3"]);
});

test("formatSnapshotAge formats seconds, minutes, hours, and days cleanly", () => {
  const now = 1_700_000_000_000;
  assert.equal(formatSnapshotAge(now - 15_000, now), "just now");
  assert.equal(formatSnapshotAge(now - 5 * 60_000, now), "5m ago");
  assert.equal(formatSnapshotAge(now - 3 * 3600_000, now), "3h ago");
  assert.equal(formatSnapshotAge(now - 2 * 86_400_000, now), "2d ago");
});

test("buildJiraHierarchy nests sub-tasks under in-list parents and keeps orphan sub-tasks visible", () => {
  const issues: JiraIssue[] = [
    makeIssue({ key: "SIM-142", issueType: "Bug" }),
    makeIssue({ key: "SIM-168", issueType: "Sub-task", parentKey: "SIM-142" }),
    makeIssue({ key: "SIM-169", issueType: "Sub-task", parentKey: "SIM-142" }),
    makeIssue({ key: "SIM-170", issueType: "Sub-task", parentKey: "SIM-999" }), // parent not in list
  ];

  const { topLevel, subtasksByParent } = buildJiraHierarchy(issues);
  assert.deepEqual(
    topLevel.map((i) => i.key),
    ["SIM-142", "SIM-170"],
  );
  assert.deepEqual(
    subtasksByParent.get("SIM-142")?.map((i) => i.key),
    ["SIM-168", "SIM-169"],
  );
});

test("parseBitbucketVirtualUriParts parses project, repo, path, prId, and side", () => {
  const parsed = parseBitbucketVirtualUriParts({
    scheme: BITBUCKET_DIFF_SCHEME,
    path: "/SIM/dds-core/src/qos/EntityState.xml",
    query: "ref=abc123&empty=0&prId=409&side=head",
  });
  assert.deepEqual(parsed, {
    projectKey: "SIM",
    repoSlug: "dds-core",
    filePath: "src/qos/EntityState.xml",
    ref: "abc123",
    empty: false,
    prId: 409,
    side: "head",
  });

  assert.equal(
    parseBitbucketVirtualUriParts({ scheme: "file", path: "/SIM/dds-core/a.ts", query: "" }),
    undefined,
  );
});

test("PR ergonomics: buildAutoPrDescription, parseReviewerList, remembered reviewers, and template discovery", async () => {
  const desc = buildAutoPrDescription({
    jiraKey: "SIM-142",
    template: "## Summary\nDescribe changes here.",
    commits: ["fix: align QoS durability", "test: add late-joiner smoke check"],
  });
  assert.match(desc, /## Summary/);
  assert.match(desc, /Linked Jira issue: SIM-142/);
  assert.match(desc, /- fix: align QoS durability/);

  // Deduplicates reviewer usernames case-insensitively
  assert.deepEqual(parseReviewerList("alex, jordan; ALEX,  casey "), ["alex", "jordan", "casey"]);

  // Remembers reviewers per repo with settings fallback
  const memento = createMemoryMemento() as Parameters<typeof getRememberedReviewers>[0];
  assert.deepEqual(
    getRememberedReviewers(memento, "sim", "DDS-Core", { "SIM/dds-core": ["jordan"] }),
    ["jordan"],
  );
  await saveRememberedReviewers(memento, "SIM", "dds-core", ["alex", "casey"]);
  assert.deepEqual(
    getRememberedReviewers(memento, "sim", "dds-core", { "SIM/dds-core": ["jordan"] }),
    ["alex", "casey"],
  );

  // Finds repo PR template in priority order
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "engineering-workbench-pr-tpl-"));
  try {
    await fs.mkdir(path.join(tmpDir, ".bitbucket"), { recursive: true });
    await fs.writeFile(
      path.join(tmpDir, ".bitbucket", "PULL_REQUEST_TEMPLATE.md"),
      "## Checklist\n- [ ] Unit tests\n",
      "utf8",
    );
    const tpl = await findRepoPrTemplate(tmpDir);
    assert.equal(tpl?.relativePath, ".bitbucket/PULL_REQUEST_TEMPLATE.md");
    assert.match(tpl?.content ?? "", /Unit tests/);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
