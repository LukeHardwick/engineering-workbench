import type {
  BambooBuildDetail,
  BambooBuildSummary,
  BambooPlanSummary,
  BitbucketCommentAnchor,
  BitbucketCommentSeverity,
  BitbucketPrFileChange,
  BitbucketPullRequest,
  BitbucketReviewStatus,
  ConnectionHealthResult,
  CreateJiraIssueInput,
  CreatePullRequestInput,
  JiraBoardColumn,
  JiraBoardData,
  JiraBoardSummary,
  JiraCreateFieldMeta,
  JiraIssue,
  JiraIssueTypeMeta,
  JiraProjectSummary,
  JiraTransition,
} from "../models/types.js";
import { extractAllJiraKeys } from "../utils/jiraKeys.js";
import type { BambooProvider, BitbucketProvider, JiraProvider } from "./types.js";

const INITIAL_DEMO_ISSUES: JiraIssue[] = [
  {
    key: "SIM-142",
    summary: "Fix DDS QoS reliability mismatch on EntityState topic",
    description:
      "C++ publisher uses RELIABLE + TRANSIENT_LOCAL while the C# telemetry subscriber defaults to BEST_EFFORT, causing silent sample drops during federation startup.\n\nAcceptance criteria:\n- Align QoS XML profiles across C++ and C# wrappers\n- Add automated integration check in Bamboo smoke suite",
    status: "In Progress",
    statusCategory: "inprogress",
    priority: "High",
    issueType: "Bug",
    assignee: { username: "morgan", displayName: "Morgan (Senior)" },
    reporter: { username: "alex", displayName: "Alex (Sim Eng)" },
    epicKey: "SIM-100",
    epicName: "DDS Reliability",
    labels: ["dds", "cpp", "csharp"],
    updated: new Date(Date.now() - 25 * 60_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-142",
    comments: [
      {
        id: "c1",
        author: "Alex (Sim Eng)",
        body: "Reproduced reliably on RTI Connext 7 when late-joiner connects 5s after federation start.",
        created: new Date(Date.now() - 40 * 60_000).toISOString(),
      },
    ],
  },
  {
    key: "SIM-158",
    summary: "Update HLA RPR-FOM 2.0 interaction decoder for Java federate",
    description:
      "Add support for WeaponFire and MunitionDetonation extended parameters in the Java RTIambassador bridge.\n\nNotes: Verify big-endian padding matches C++ federate struct layout.",
    status: "In Review",
    statusCategory: "inprogress",
    priority: "Medium",
    issueType: "Story",
    assignee: { username: "morgan", displayName: "Morgan (Senior)" },
    reporter: { username: "jordan", displayName: "Jordan (Lead)" },
    epicKey: "SIM-110",
    epicName: "HLA RPR-FOM 2.0",
    labels: ["hla", "java", "fom"],
    updated: new Date(Date.now() - 3 * 3600_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-158",
    comments: [],
  },
  {
    key: "SIM-163",
    summary: "Create VS Code Team Starter Pack for C++/C#/Java onboarding",
    description:
      "Bundle standard extensions, CMake/dotnet/Java settings, and Single Pane of Glass so all 5 team members get a consistent setup.",
    status: "To Do",
    statusCategory: "todo",
    priority: "Medium",
    issueType: "Task",
    assignee: { username: "morgan", displayName: "Morgan (Senior)" },
    reporter: { username: "morgan", displayName: "Morgan (Senior)" },
    epicKey: "SIM-120",
    epicName: "Dev Experience",
    labels: ["dx", "vscode"],
    updated: new Date(Date.now() - 18 * 3600_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-163",
    comments: [],
  },
  {
    key: "SIM-151",
    summary: "Guard null HLA object instance handle in C++ ambassador callback",
    description:
      "Prevent segfault when removeObjectInstance fires before local registry completes registration.",
    status: "In Review",
    statusCategory: "inprogress",
    priority: "High",
    issueType: "Bug",
    assignee: { username: "casey", displayName: "Casey (Junior Eng)" },
    reporter: { username: "morgan", displayName: "Morgan (Senior)" },
    epicKey: "SIM-110",
    epicName: "HLA RPR-FOM 2.0",
    labels: ["hla", "cpp"],
    updated: new Date(Date.now() - 20 * 60_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-151",
    comments: [],
  },
  {
    key: "SIM-160",
    summary: "Add DDS partition filter config to C# Scenario Monitor",
    description: "Allow operators to filter live EntityState topics by federation partition name.",
    status: "In Progress",
    statusCategory: "inprogress",
    priority: "Medium",
    issueType: "Story",
    assignee: { username: "alex", displayName: "Alex (Sim Eng)" },
    reporter: { username: "jordan", displayName: "Jordan (Lead)" },
    epicKey: "SIM-100",
    epicName: "DDS Reliability",
    labels: ["dds", "csharp"],
    updated: new Date(Date.now() - 2 * 3600_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-160",
    comments: [],
  },
  {
    key: "SIM-165",
    summary: "Benchmark HLA time-advance grant latency under 500-entity load",
    description: "Measure 99th-percentile TAG latency across C++ and Java federates.",
    status: "To Do",
    statusCategory: "todo",
    priority: "Low",
    issueType: "Task",
    assignee: { username: "casey", displayName: "Casey (Junior Eng)" },
    reporter: { username: "jordan", displayName: "Jordan (Lead)" },
    epicKey: "SIM-110",
    epicName: "HLA RPR-FOM 2.0",
    labels: ["hla", "perf"],
    updated: new Date(Date.now() - 6 * 3600_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-165",
    comments: [],
  },
  {
    key: "SIM-139",
    summary: "Migrate Bamboo C++20 build agents to Ninja generator",
    description: "Cuts incremental C++ CI build time by ~45%.",
    status: "Done",
    statusCategory: "done",
    priority: "Medium",
    issueType: "Task",
    assignee: { username: "jordan", displayName: "Jordan (Lead)" },
    reporter: { username: "morgan", displayName: "Morgan (Senior)" },
    epicKey: "SIM-120",
    epicName: "Dev Experience",
    labels: ["ci", "cpp"],
    updated: new Date(Date.now() - 26 * 3600_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-139",
    comments: [],
  },
  {
    key: "SIM-168",
    summary: "Align C# DataReader QoS XML durability profile to TRANSIENT_LOCAL",
    description: "Sub-task of SIM-142: update C# subscriber QoS profile and unit tests.",
    status: "In Progress",
    statusCategory: "inprogress",
    priority: "High",
    issueType: "Sub-task",
    assignee: { username: "morgan", displayName: "Morgan (Senior)" },
    reporter: { username: "morgan", displayName: "Morgan (Senior)" },
    epicKey: "SIM-100",
    epicName: "DDS Reliability",
    parentKey: "SIM-142",
    parentSummary: "Fix DDS QoS reliability mismatch on EntityState topic",
    labels: ["dds", "csharp"],
    updated: new Date(Date.now() - 15 * 60_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-168",
    comments: [],
  },
  {
    key: "SIM-169",
    summary: "Add Bamboo smoke test for late-joiner DDS discovery",
    description: "Sub-task of SIM-142: verify late-joiner receives cached EntityState samples.",
    status: "To Do",
    statusCategory: "todo",
    priority: "Medium",
    issueType: "Sub-task",
    assignee: { username: "morgan", displayName: "Morgan (Senior)" },
    reporter: { username: "morgan", displayName: "Morgan (Senior)" },
    epicKey: "SIM-100",
    epicName: "DDS Reliability",
    parentKey: "SIM-142",
    parentSummary: "Fix DDS QoS reliability mismatch on EntityState topic",
    labels: ["dds", "ci"],
    updated: new Date(Date.now() - 10 * 60_000).toISOString(),
    browseUrl: "https://jira.internal.example/browse/SIM-169",
    comments: [],
  },
];

const DEMO_BOARDS: JiraBoardSummary[] = [
  { id: 1, name: "Sim Core — Sprint Board", type: "scrum" },
  { id: 2, name: "Sim Tools — Kanban", type: "kanban" },
];

const DEMO_COLUMNS: JiraBoardColumn[] = [
  { name: "To Do", statuses: ["To Do"], category: "todo" },
  { name: "In Progress", statuses: ["In Progress"], category: "inprogress" },
  { name: "In Review", statuses: ["In Review"], category: "inprogress" },
  { name: "Done", statuses: ["Done"], category: "done" },
];

const DEMO_PROJECTS: JiraProjectSummary[] = [
  { key: "SIM", name: "Simulation Core (DDS / HLA)" },
  { key: "TOOLS", name: "Developer Tooling & CI" },
];

const DEMO_ISSUE_TYPES_BY_PROJECT: Record<string, JiraIssueTypeMeta[]> = {
  SIM: [
    { id: "1", name: "Epic", subtask: false },
    { id: "2", name: "Story", subtask: false },
    { id: "3", name: "Task", subtask: false },
    { id: "4", name: "Bug", subtask: false },
    { id: "5", name: "Sub-task", subtask: true },
  ],
  TOOLS: [
    { id: "1", name: "Epic", subtask: false },
    { id: "2", name: "Story", subtask: false },
    { id: "4", name: "Bug", subtask: false },
  ],
};

const DEMO_CREATE_FIELDS_BY_TYPE: Record<string, JiraCreateFieldMeta[]> = {
  "1": [
    // Epic
    {
      key: "customfield_10011",
      name: "Epic Name",
      required: true,
      inputType: "text",
      schemaType: "string",
    },
    {
      key: "customfield_10402",
      name: "Acceptance Criteria",
      required: false,
      inputType: "textarea",
      schemaType: "string",
    },
    {
      key: "customfield_10415",
      name: "Target Release Date",
      required: false,
      inputType: "date",
      schemaType: "date",
    },
  ],
  "2": [
    // Story
    {
      key: "customfield_10402",
      name: "Acceptance Criteria",
      required: true,
      inputType: "textarea",
      schemaType: "string",
    },
    {
      key: "customfield_10016",
      name: "Story Points",
      required: false,
      inputType: "number",
      schemaType: "number",
    },
    {
      key: "customfield_10410",
      name: "Simulation Subsystem",
      required: false,
      inputType: "select",
      allowedValues: ["DDS Core", "HLA Bridge", "Scenario Monitor", "Java Federate", "CI / Tooling"],
      schemaType: "option",
    },
    {
      key: "customfield_10415",
      name: "Target Date",
      required: false,
      inputType: "date",
      schemaType: "date",
    },
  ],
  "3": [
    // Task
    {
      key: "customfield_10402",
      name: "Acceptance Criteria",
      required: false,
      inputType: "textarea",
      schemaType: "string",
    },
    {
      key: "customfield_10016",
      name: "Story Points",
      required: false,
      inputType: "number",
      schemaType: "number",
    },
    {
      key: "customfield_10410",
      name: "Simulation Subsystem",
      required: false,
      inputType: "select",
      allowedValues: ["DDS Core", "HLA Bridge", "Scenario Monitor", "Java Federate", "CI / Tooling"],
      schemaType: "option",
    },
  ],
  "4": [
    // Bug
    {
      key: "customfield_10420",
      name: "Steps to Reproduce",
      required: true,
      inputType: "textarea",
      schemaType: "string",
    },
    {
      key: "customfield_10421",
      name: "Severity",
      required: true,
      inputType: "select",
      allowedValues: ["Critical", "Major", "Minor"],
      schemaType: "option",
    },
    {
      key: "customfield_10410",
      name: "Simulation Subsystem",
      required: false,
      inputType: "select",
      allowedValues: ["DDS Core", "HLA Bridge", "Scenario Monitor", "Java Federate", "CI / Tooling"],
      schemaType: "option",
    },
  ],
  "5": [
    // Sub-task
    {
      key: "customfield_10402",
      name: "Acceptance Criteria",
      required: false,
      inputType: "textarea",
      schemaType: "string",
    },
    {
      key: "customfield_10016",
      name: "Story Points",
      required: false,
      inputType: "number",
      schemaType: "number",
    },
  ],
};

const DEMO_PR_FILES: Record<string, { changes: BitbucketPrFileChange[]; files: Record<string, { base: string; head: string }> }> = {
  "SIM/hla-cpp-bridge/412": {
    changes: [
      { path: "src/ambassador/ObjectRegistry.cpp", changeType: "MODIFY" },
      { path: "tests/ObjectRegistryTests.cpp", changeType: "ADD" },
    ],
    files: {
      "src/ambassador/ObjectRegistry.cpp": {
        base: `#include "ObjectRegistry.hpp"\n#include "Logger.hpp"\n\nnamespace sim::hla {\n\nvoid ObjectRegistry::removeObjectInstance(rti1516e::ObjectInstanceHandle handle) {\n  auto it = instances_.find(handle);\n  auto& entry = it->second;\n  entry.markRemoved();\n  instances_.erase(it);\n}\n\n} // namespace sim::hla\n`,
        head: `#include "ObjectRegistry.hpp"\n#include "Logger.hpp"\n\nnamespace sim::hla {\n\nvoid ObjectRegistry::removeObjectInstance(rti1516e::ObjectInstanceHandle handle) {\n  auto it = instances_.find(handle);\n  if (it == instances_.end()) {\n    Logger::warn("Ignoring removeObjectInstance for unknown handle {}", handle.toString());\n    return;\n  }\n  auto& entry = it->second;\n  entry.markRemoved();\n  instances_.erase(it);\n}\n\n} // namespace sim::hla\n`,
      },
      "tests/ObjectRegistryTests.cpp": {
        base: "",
        head: `#include <gtest/gtest.h>\n#include "ObjectRegistry.hpp"\n\nTEST(ObjectRegistryTests, IgnoresRemoveBeforeDiscovery) {\n  sim::hla::ObjectRegistry registry;\n  rti1516e::ObjectInstanceHandle unknownHandle{};\n  EXPECT_NO_THROW(registry.removeObjectInstance(unknownHandle));\n}\n`,
      },
    },
  },
  "SIM/scenario-monitor-cs/415": {
    changes: [{ path: "src/Dds/PartitionFilterConfig.cs", changeType: "MODIFY" }],
    files: {
      "src/Dds/PartitionFilterConfig.cs": {
        base: `namespace Sim.ScenarioMonitor.Dds;\n\npublic sealed class PartitionFilterConfig\n{\n    public string DomainId { get; init; } = "0";\n}\n`,
        head: `namespace Sim.ScenarioMonitor.Dds;\n\npublic sealed class PartitionFilterConfig\n{\n    public string DomainId { get; init; } = "0";\n    public IReadOnlyList<string> Partitions { get; init; } = ["*"];\n\n    public bool Matches(string partition) =>\n        Partitions.Contains("*") || Partitions.Contains(partition, StringComparer.OrdinalIgnoreCase);\n}\n`,
      },
    },
  },
  "SIM/dds-core/409": {
    changes: [{ path: "config/EntityStateQos.xml", changeType: "MODIFY" }],
    files: {
      "config/EntityStateQos.xml": {
        base: `<qos_profile name="EntityStateProfile">\n  <datareader_qos>\n    <reliability><kind>BEST_EFFORT_RELIABILITY_QOS</kind></reliability>\n    <durability><kind>VOLATILE_DURABILITY_QOS</kind></durability>\n  </datareader_qos>\n</qos_profile>\n`,
        head: `<qos_profile name="EntityStateProfile">\n  <datareader_qos>\n    <reliability><kind>RELIABLE_RELIABILITY_QOS</kind></reliability>\n    <durability><kind>TRANSIENT_LOCAL_DURABILITY_QOS</kind></durability>\n  </datareader_qos>\n</qos_profile>\n`,
      },
    },
  },
};

const INITIAL_DEMO_PRS: BitbucketPullRequest[] = [
  {
    id: 412,
    title: "SIM-151: Guard null HLA object instance handle in C++ ambassador callback",
    description:
      "Prevents crash when `removeObjectInstance` arrives before local cache registration completes.\n\nTested with 200-entity scenario replay.",
    state: "OPEN",
    projectKey: "SIM",
    repoSlug: "hla-cpp-bridge",
    sourceBranch: "bugfix/SIM-151-null-object-handle",
    targetBranch: "develop",
    author: "casey",
    authorDisplayName: "Casey (Junior Eng)",
    reviewers: [
      { username: "morgan", displayName: "Morgan (Senior)", status: "UNAPPROVED" },
      { username: "jordan", displayName: "Jordan (Lead)", status: "APPROVED" },
    ],
    updatedDate: Date.now() - 18 * 60_000,
    browseUrl: "https://bitbucket.internal.example/projects/SIM/repos/hla-cpp-bridge/pull-requests/412",
    commentCount: 2,
    comments: [
      {
        id: 901,
        author: "Jordan (Lead)",
        text: "Nice catch! Could we also log a warning with the handle ID so it shows up in replay diagnostics?",
        createdDate: Date.now() - 35 * 60_000,
        filePath: "src/ambassador/ObjectRegistry.cpp",
        line: 184,
        severity: "BLOCKER",
        state: "OPEN",
      },
      {
        id: 902,
        author: "Casey (Junior Eng)",
        text: "Good idea — pushed a commit adding structured logging.",
        createdDate: Date.now() - 18 * 60_000,
        severity: "NORMAL",
      },
    ],
    linkedJiraKeys: ["SIM-151"],
  },
  {
    id: 415,
    title: "SIM-160: Add DDS partition filter config to C# Scenario Monitor",
    description: "Allows operators to filter live EntityState topics by federation partition name.",
    state: "OPEN",
    projectKey: "SIM",
    repoSlug: "scenario-monitor-cs",
    sourceBranch: "feature/SIM-160-dds-partition-filter",
    targetBranch: "develop",
    author: "alex",
    authorDisplayName: "Alex (Sim Eng)",
    reviewers: [{ username: "morgan", displayName: "Morgan (Senior)", status: "UNAPPROVED" }],
    updatedDate: Date.now() - 2 * 3600_000,
    browseUrl: "https://bitbucket.internal.example/projects/SIM/repos/scenario-monitor-cs/pull-requests/415",
    commentCount: 0,
    comments: [],
    linkedJiraKeys: ["SIM-160"],
  },
  {
    id: 409,
    title: "SIM-142: Align DDS EntityState QoS profile across C++ & C#",
    description: "Updates shared QoS XML profile and adds unit tests validating reliability + durability settings.",
    state: "OPEN",
    projectKey: "SIM",
    repoSlug: "dds-core",
    sourceBranch: "bugfix/SIM-142-dds-qos-reliability",
    targetBranch: "develop",
    author: "morgan",
    authorDisplayName: "Morgan (Senior)",
    reviewers: [
      { username: "alex", displayName: "Alex (Sim Eng)", status: "APPROVED" },
      { username: "casey", displayName: "Casey (Junior Eng)", status: "UNAPPROVED" },
    ],
    updatedDate: Date.now() - 45 * 60_000,
    browseUrl: "https://bitbucket.internal.example/projects/SIM/repos/dds-core/pull-requests/409",
    commentCount: 1,
    comments: [
      {
        id: 880,
        author: "Alex (Sim Eng)",
        text: "Tested locally against the C# monitor — zero dropped startup packets now.",
        createdDate: Date.now() - 50 * 60_000,
      },
    ],
    linkedJiraKeys: ["SIM-142"],
  },
];

export class MockJiraProvider implements JiraProvider {
  readonly mode = "demo" as const;
  private issues: JiraIssue[] = structuredClone(INITIAL_DEMO_ISSUES);
  private nextIssueNum = 170;

  async testConnection(): Promise<ConnectionHealthResult> {
    return {
      service: "jira",
      ok: true,
      latencyMs: 1,
      userDisplayName: "Morgan (Demo Mode)",
    };
  }

  async listMyIssues(jql?: string): Promise<JiraIssue[]> {
    const q = (jql ?? "").toLowerCase();
    if (q.includes("assignee = currentuser()")) {
      return structuredClone(
        this.issues.filter((i) => i.assignee?.username === "morgan" && i.statusCategory !== "done"),
      );
    }
    if (q.includes("reporter = currentuser()")) {
      return structuredClone(this.issues.filter((i) => i.reporter?.username === "morgan"));
    }
    if (q.includes("resolution = unresolved")) {
      return structuredClone(this.issues.filter((i) => i.statusCategory !== "done"));
    }
    return structuredClone(this.issues);
  }

  async getIssue(issueKey: string): Promise<JiraIssue | undefined> {
    const found = this.issues.find((i) => i.key.toUpperCase() === issueKey.toUpperCase());
    return found ? structuredClone(found) : undefined;
  }

  async getTransitions(): Promise<JiraTransition[]> {
    return [
      { id: "11", name: "To Do", toStatus: "To Do", toCategory: "todo", requiredFields: [] },
      { id: "21", name: "In Progress", toStatus: "In Progress", toCategory: "inprogress", requiredFields: [] },
      { id: "31", name: "In Review", toStatus: "In Review", toCategory: "inprogress", requiredFields: [] },
      {
        id: "41",
        name: "Done",
        toStatus: "Done",
        toCategory: "done",
        requiredFields: [
          {
            key: "resolution",
            name: "Resolution",
            required: true,
            allowedValues: ["Fixed", "Done", "Won't Do", "Duplicate"],
          },
        ],
      },
    ];
  }

  async transitionIssue(
    issueKey: string,
    transitionId: string,
    fields?: Record<string, unknown>,
  ): Promise<void> {
    const issue = this.issues.find((i) => i.key.toUpperCase() === issueKey.toUpperCase());
    if (!issue) return;
    const transitions = await this.getTransitions();
    const target = transitions.find((t) => t.id === transitionId);
    if (!target) return;

    for (const req of target.requiredFields) {
      if (!fields || fields[req.key] === undefined || fields[req.key] === "") {
        throw new Error(`Transition '${target.name}' requires field '${req.name}'.`);
      }
    }

    issue.status = target.toStatus;
    issue.statusCategory = target.toCategory;
    issue.updated = new Date().toISOString();
  }

  async addComment(issueKey: string, body: string): Promise<void> {
    const issue = this.issues.find((i) => i.key.toUpperCase() === issueKey.toUpperCase());
    if (!issue) return;
    issue.comments ??= [];
    issue.comments.push({
      id: `demo-${Date.now()}`,
      author: "Morgan (Demo Mode)",
      body,
      created: new Date().toISOString(),
    });
    issue.updated = new Date().toISOString();
  }

  async listBoards(): Promise<JiraBoardSummary[]> {
    return structuredClone(DEMO_BOARDS);
  }

  async getBoardData(boardId?: number): Promise<JiraBoardData> {
    const board = DEMO_BOARDS.find((b) => b.id === boardId) ?? DEMO_BOARDS[0]!;
    const filteredIssues =
      board.id === 2
        ? this.issues.filter((i) => i.epicKey === "SIM-120" || i.labels.includes("dx"))
        : this.issues;

    return {
      board: structuredClone(board),
      sprintName: board.type === "scrum" ? "Sprint 24 — Federation Stability" : undefined,
      columns: structuredClone(DEMO_COLUMNS),
      issues: structuredClone(filteredIssues),
    };
  }

  async listProjects(): Promise<JiraProjectSummary[]> {
    return structuredClone(DEMO_PROJECTS);
  }

  async getCreateIssueTypes(projectKey: string): Promise<JiraIssueTypeMeta[]> {
    return structuredClone(
      DEMO_ISSUE_TYPES_BY_PROJECT[projectKey.toUpperCase()] ?? DEMO_ISSUE_TYPES_BY_PROJECT.SIM!,
    );
  }

  async getCreateFields(_projectKey: string, issueTypeId: string): Promise<JiraCreateFieldMeta[]> {
    return structuredClone(DEMO_CREATE_FIELDS_BY_TYPE[issueTypeId] ?? []);
  }

  async createIssue(input: CreateJiraIssueInput): Promise<JiraIssue> {
    const key = `${input.projectKey.toUpperCase()}-${this.nextIssueNum++}`;
    let fullDescription = input.description;
    if (input.customFields && Object.keys(input.customFields).length > 0) {
      const extras = Object.entries(input.customFields)
        .filter(([, v]) => v !== undefined && v !== "")
        .map(([k, v]) => {
          const formatted =
            typeof v === "object" && v !== null && "value" in v
              ? String((v as { value: unknown }).value)
              : String(v);
          return `- ${k}: ${formatted}`;
        })
        .join("\n");
      if (extras) {
        fullDescription = `${fullDescription ? `${fullDescription}\n\n` : ""}--- Additional Fields ---\n${extras}`;
      }
    }
    const parentIssue = input.parentKey
      ? this.issues.find((i) => i.key.toUpperCase() === input.parentKey!.toUpperCase())
      : undefined;
    const created: JiraIssue = {
      key,
      summary: input.summary,
      description: fullDescription,
      status: "To Do",
      statusCategory: "todo",
      priority: input.priority ?? "Medium",
      issueType: input.issueTypeName,
      assignee: { username: "morgan", displayName: "Morgan (Senior)" },
      reporter: { username: "morgan", displayName: "Morgan (Senior)" },
      epicKey: input.epicKey ?? parentIssue?.epicKey,
      epicName: input.epicName ?? parentIssue?.epicName,
      parentKey: input.parentKey,
      parentSummary: parentIssue?.summary,
      labels: [],
      updated: new Date().toISOString(),
      browseUrl: `https://jira.internal.example/browse/${key}`,
      comments: [],
    };
    this.issues.unshift(created);
    return structuredClone(created);
  }

  invalidateCache(): void {
    // No-op in demo mode
  }

  dispose(): void {
    // No-op
  }
}

export class MockBitbucketProvider implements BitbucketProvider {
  readonly mode = "demo" as const;
  private prs: BitbucketPullRequest[] = structuredClone(INITIAL_DEMO_PRS);
  private nextId = 420;

  async testConnection(): Promise<ConnectionHealthResult> {
    return {
      service: "bitbucket",
      ok: true,
      latencyMs: 1,
      userDisplayName: "Morgan (Demo Mode)",
    };
  }

  async listPullRequestsToReview(): Promise<BitbucketPullRequest[]> {
    return structuredClone(
      // Mirrors the server's `participantStatus=UNAPPROVED`: only PRs still awaiting my review.
      this.prs.filter(
        (pr) =>
          pr.state === "OPEN" &&
          pr.reviewers.some((r) => r.username === "morgan" && r.status === "UNAPPROVED"),
      ),
    );
  }

  async listMyOpenPullRequests(): Promise<BitbucketPullRequest[]> {
    return structuredClone(this.prs.filter((pr) => pr.state === "OPEN" && pr.author === "morgan"));
  }

  async getPullRequest(
    projectKey: string,
    repoSlug: string,
    prId: number,
  ): Promise<BitbucketPullRequest | undefined> {
    const found = this.prs.find(
      (pr) => pr.projectKey === projectKey && pr.repoSlug === repoSlug && pr.id === prId,
    );
    if (!found) return undefined;
    const clone = structuredClone(found);
    clone.changedFiles = await this.listPullRequestChanges(projectKey, repoSlug, prId);
    return clone;
  }

  async listPullRequestChanges(
    projectKey: string,
    repoSlug: string,
    prId: number,
  ): Promise<BitbucketPrFileChange[]> {
    const entry = DEMO_PR_FILES[`${projectKey}/${repoSlug}/${prId}`];
    return entry ? structuredClone(entry.changes) : [];
  }

  async getFileContentAtRef(
    projectKey: string,
    repoSlug: string,
    filePath: string,
    ref: string,
  ): Promise<string> {
    for (const [prKey, entry] of Object.entries(DEMO_PR_FILES)) {
      if (!prKey.startsWith(`${projectKey}/${repoSlug}/`)) continue;
      const file = entry.files[filePath];
      if (!file) continue;
      return ref === "develop" || ref === "main" ? file.base : file.head;
    }
    return `// Demo file preview for ${projectKey}/${repoSlug}/${filePath} @ ${ref}\n`;
  }

  async setReviewStatus(
    projectKey: string,
    repoSlug: string,
    prId: number,
    status: BitbucketReviewStatus,
  ): Promise<void> {
    const pr = this.prs.find(
      (p) => p.projectKey === projectKey && p.repoSlug === repoSlug && p.id === prId,
    );
    if (!pr) return;
    const reviewer = pr.reviewers.find((r) => r.username === "morgan");
    if (reviewer) {
      reviewer.status = status;
    } else {
      pr.reviewers.push({ username: "morgan", displayName: "Morgan (Senior)", status });
    }
    pr.updatedDate = Date.now();
  }

  async addComment(
    projectKey: string,
    repoSlug: string,
    prId: number,
    text: string,
    _signal?: AbortSignal,
    anchor?: BitbucketCommentAnchor,
    severity: BitbucketCommentSeverity = "NORMAL",
    parentId?: number,
  ): Promise<void> {
    const pr = this.prs.find(
      (p) => p.projectKey === projectKey && p.repoSlug === repoSlug && p.id === prId,
    );
    if (!pr) return;
    pr.comments ??= [];
    const parent = parentId === undefined ? undefined : pr.comments.find((c) => c.id === parentId);
    pr.comments.push({
      id: Date.now(),
      author: "Morgan (Demo Mode)",
      text,
      createdDate: Date.now(),
      filePath: parent ? parent.filePath : anchor?.filePath,
      line: parent ? parent.line : anchor?.line,
      fileType: parent ? parent.fileType : anchor ? "TO" : undefined,
      parentId: parent?.id,
      severity,
      state: severity === "BLOCKER" ? "OPEN" : undefined,
    });
    pr.commentCount = pr.comments.length;
    pr.updatedDate = Date.now();
  }

  async createPullRequest(input: CreatePullRequestInput): Promise<BitbucketPullRequest> {
    const created: BitbucketPullRequest = {
      id: this.nextId++,
      title: input.title,
      description: input.description,
      state: "OPEN",
      projectKey: input.projectKey,
      repoSlug: input.repoSlug,
      sourceBranch: input.sourceBranch,
      targetBranch: input.targetBranch,
      author: "morgan",
      authorDisplayName: "Morgan (Senior)",
      reviewers: (input.reviewerUsernames ?? []).map((u) => ({
        username: u,
        displayName: u,
        status: "UNAPPROVED",
      })),
      updatedDate: Date.now(),
      browseUrl: `https://bitbucket.internal.example/projects/${input.projectKey}/repos/${input.repoSlug}/pull-requests/${this.nextId - 1}`,
      commentCount: 0,
      comments: [],
      linkedJiraKeys: extractAllJiraKeys(`${input.sourceBranch} ${input.title} ${input.description}`),
    };
    this.prs.unshift(created);
    return structuredClone(created);
  }

  invalidateCache(): void {
    // No-op in demo mode
  }

  dispose(): void {
    // No-op
  }
}

const DEMO_BAMBOO_PLANS: BambooPlanSummary[] = [
  {
    key: "SIM-DDS",
    projectKey: "SIM",
    projectName: "Simulation Core",
    shortName: "DDS C++ & C# Bridge",
    name: "Simulation Core - DDS C++ & C# Bridge",
    enabled: true,
    isBuilding: false,
    isActive: false,
    browseUrl: "https://bamboo.internal.example/browse/SIM-DDS",
  },
  {
    key: "SIM-HLA",
    projectKey: "SIM",
    projectName: "Simulation Core",
    shortName: "HLA RPR-FOM Java Federate",
    name: "Simulation Core - HLA RPR-FOM Java Federate",
    enabled: true,
    isBuilding: true,
    isActive: true,
    browseUrl: "https://bamboo.internal.example/browse/SIM-HLA",
  },
  {
    key: "SIM-MON",
    projectKey: "SIM",
    projectName: "Simulation Core",
    shortName: "Scenario Monitor (.NET 8)",
    name: "Simulation Core - Scenario Monitor (.NET 8)",
    enabled: true,
    isBuilding: false,
    isActive: false,
    browseUrl: "https://bamboo.internal.example/browse/SIM-MON",
  },
];

const INITIAL_DEMO_BUILDS: BambooBuildDetail[] = [
  {
    resultKey: "SIM-DDS0-42",
    planKey: "SIM-DDS0",
    masterPlanKey: "SIM-DDS",
    planName: "DDS C++ & C# Bridge",
    projectName: "Simulation Core",
    branchName: "feature/SIM-142-fix-dds-qos",
    buildNumber: 42,
    state: "Failed",
    lifeCycleState: "Finished",
    buildReason: "Updated by Morgan (commit a91f3c2: align QoS reliability)",
    durationMs: 148_400,
    startedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
    completedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
    successfulTestCount: 184,
    failedTestCount: 2,
    skippedTestCount: 1,
    vcsRevisionKey: "a91f3c2d8e44",
    linkedJiraKeys: ["SIM-142"],
    browseUrl: "https://bamboo.internal.example/browse/SIM-DDS0-42",
    stages: [
      {
        name: "Compile & Package",
        state: "Successful",
        jobs: [
          {
            key: "SIM-DDS0-CPP-42",
            shortKey: "CPP",
            name: "Build C++20 Federate (Ninja)",
            state: "Successful",
            durationMs: 62_100,
            successfulTestCount: 48,
            failedTestCount: 0,
            skippedTestCount: 0,
            failedTests: [],
          },
          {
            key: "SIM-DDS0-CS-42",
            shortKey: "CS",
            name: "Build C# Telemetry Wrapper",
            state: "Successful",
            durationMs: 31_800,
            successfulTestCount: 64,
            failedTestCount: 0,
            skippedTestCount: 0,
            failedTests: [],
          },
        ],
      },
      {
        name: "Integration & Smoke Tests",
        state: "Failed",
        jobs: [
          {
            key: "SIM-DDS0-SMOKE-42",
            shortKey: "SMOKE",
            name: "RTI Connext QoS Smoke Suite",
            state: "Failed",
            durationMs: 54_500,
            successfulTestCount: 72,
            failedTestCount: 2,
            skippedTestCount: 1,
            failedTests: [
              {
                className: "Sim.Dds.Tests.EntityStateQosTests",
                methodName: "LateJoinerReceivesTransientLocalSamples",
                durationMs: 5120,
                errorMessage:
                  "Xunit.Sdk.EqualException: Expected 10 EntityState samples within 5000ms, but received 0.\n  at Sim.Dds.Tests.EntityStateQosTests.LateJoinerReceivesTransientLocalSamples() in /src/tests/EntityStateQosTests.cs:line 87\n  Hint: Reader durability QoS resolved to VOLATILE instead of TRANSIENT_LOCAL.",
              },
              {
                className: "Sim.Dds.Tests.EntityStateQosTests",
                methodName: "XmlProfileMatchesPublisherReliability",
                durationMs: 142,
                errorMessage:
                  "Assert.Equal() Failure: Strings differ\nExpected: RELIABLE_RELIABILITY_QOS\nActual:   BEST_EFFORT_RELIABILITY_QOS\n  at Sim.Dds.Tests.EntityStateQosTests.XmlProfileMatchesPublisherReliability() in /src/tests/EntityStateQosTests.cs:line 114",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    resultKey: "SIM-HLA3-19",
    planKey: "SIM-HLA3",
    masterPlanKey: "SIM-HLA",
    planName: "HLA RPR-FOM Java Federate",
    projectName: "Simulation Core",
    branchName: "feature/SIM-158-rpr-fom-decoder",
    buildNumber: 19,
    state: "InProgress",
    lifeCycleState: "InProgress",
    buildReason: "Updated by Morgan (commit 4b7e910: WeaponFire big-endian padding)",
    durationMs: 74_200,
    startedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    successfulTestCount: 112,
    failedTestCount: 0,
    skippedTestCount: 0,
    vcsRevisionKey: "4b7e910c11a2",
    linkedJiraKeys: ["SIM-158"],
    browseUrl: "https://bamboo.internal.example/browse/SIM-HLA3-19",
    stages: [
      {
        name: "Maven Build & Unit Tests",
        state: "Successful",
        jobs: [
          {
            key: "SIM-HLA3-MVN-19",
            shortKey: "MVN",
            name: "Maven Compile & JUnit 5",
            state: "Successful",
            durationMs: 49_000,
            successfulTestCount: 112,
            failedTestCount: 0,
            skippedTestCount: 0,
            failedTests: [],
          },
        ],
      },
      {
        name: "Federation Interop",
        state: "InProgress",
        jobs: [
          {
            key: "SIM-HLA3-RTI-19",
            shortKey: "RTI",
            name: "RPR-FOM 2.0 Interop Harness",
            state: "InProgress",
            durationMs: 25_200,
            successfulTestCount: 0,
            failedTestCount: 0,
            skippedTestCount: 0,
            failedTests: [],
          },
        ],
      },
    ],
  },
  {
    resultKey: "SIM-MON-108",
    planKey: "SIM-MON",
    masterPlanKey: "SIM-MON",
    planName: "Scenario Monitor (.NET 8)",
    projectName: "Simulation Core",
    branchName: "main",
    buildNumber: 108,
    state: "Successful",
    lifeCycleState: "Finished",
    buildReason: "Scheduled nightly build",
    durationMs: 92_300,
    startedAt: new Date(Date.now() - 4 * 3600_000).toISOString(),
    completedAt: new Date(Date.now() - 4 * 3600_000 + 92_300).toISOString(),
    successfulTestCount: 241,
    failedTestCount: 0,
    skippedTestCount: 3,
    vcsRevisionKey: "e2109f4c8811",
    linkedJiraKeys: [],
    browseUrl: "https://bamboo.internal.example/browse/SIM-MON-108",
    stages: [
      {
        name: "Build & Test",
        state: "Successful",
        jobs: [
          {
            key: "SIM-MON-NET-108",
            shortKey: "NET",
            name: "dotnet test --configuration Release",
            state: "Successful",
            durationMs: 92_300,
            successfulTestCount: 241,
            failedTestCount: 0,
            skippedTestCount: 3,
            failedTests: [],
          },
        ],
      },
    ],
  },
];

const DEMO_JOB_LOGS: Record<string, string> = {
  "SIM-DDS0-SMOKE-42": [
    "[12:31:02] Starting task 'RTI Connext QoS Smoke Suite' (agent: sim-linux-04)",
    "[12:31:04] Using NDDS_QOS_PROFILES=/workspace/config/EntityState_Qos.xml",
    "[12:31:06] dotnet test Sim.Dds.Tests.csproj --filter Category=Smoke --logger trx",
    "[12:31:14]   Passed  EntityStatePublisherStartsCleanly [312 ms]",
    "[12:31:15]   Passed  DomainParticipantCreatesDefaultPartition [84 ms]",
    "[12:31:21]   Failed  LateJoinerReceivesTransientLocalSamples [5 s]",
    "[12:31:21]     Error Message: Expected 10 EntityState samples within 5000ms, but received 0.",
    "[12:31:21]     WARN  [Connext] Incompatible QoS on topic 'EntityState': Writer=TRANSIENT_LOCAL, Reader=VOLATILE",
    "[12:31:22]   Failed  XmlProfileMatchesPublisherReliability [142 ms]",
    "[12:31:22]     Error Message: Expected RELIABLE_RELIABILITY_QOS, Actual BEST_EFFORT_RELIABILITY_QOS",
    "[12:31:56] Test Run Failed. Total tests: 75 | Passed: 72 | Failed: 2 | Skipped: 1",
    "[12:31:57] Failing task since return code of [dotnet test] was 1 while expected 0",
  ].join("\n"),
  "SIM-DDS0-CPP-42": [
    "[12:29:10] cmake -G Ninja -DCMAKE_BUILD_TYPE=RelWithDebInfo ..",
    "[12:29:12] -- Configuring done (1.4s)",
    "[12:29:12] -- Generating done (0.2s)",
    "[12:29:55] [142/142] Linking CXX executable bin/entity_state_federate",
    "[12:30:12] ctest --output-on-failure: 48/48 tests passed (100%)",
  ].join("\n"),
  "SIM-HLA3-RTI-19": [
    "[12:48:01] Launching Pitch pRTI 1516e CRC on localhost:8989",
    "[12:48:04] Federate 'JavaWeaponFireDecoder' joined federation 'SimTestFed'",
    "[12:48:11] Running WeaponFire big-endian interaction round-trip (500 entities)...",
    "[12:48:24] In progress: 340/500 interactions verified...",
  ].join("\n"),
};

function stripToSummary(detail: BambooBuildDetail): BambooBuildSummary {
  const { stages: _stages, ...summary } = detail;
  return summary;
}

export class MockBambooProvider implements BambooProvider {
  public readonly mode = "demo" as const;
  private readonly plans: BambooPlanSummary[] = structuredClone(DEMO_BAMBOO_PLANS);
  private readonly builds: BambooBuildDetail[] = structuredClone(INITIAL_DEMO_BUILDS);
  private readonly logs: Record<string, string> = { ...DEMO_JOB_LOGS };

  async testConnection(): Promise<ConnectionHealthResult> {
    return {
      service: "bamboo",
      ok: true,
      latencyMs: 6,
      userDisplayName: "Morgan (Demo Mode)",
    };
  }

  async listPlans(): Promise<BambooPlanSummary[]> {
    return structuredClone(this.plans);
  }

  async listRecentBuilds(planKeys?: string[], maxResults = 25): Promise<BambooBuildSummary[]> {
    const allowed = planKeys && planKeys.length > 0 ? new Set(planKeys) : undefined;
    const filtered = allowed
      ? this.builds.filter((b) => allowed.has(b.planKey) || allowed.has(b.masterPlanKey))
      : this.builds;
    return filtered.slice(0, maxResults).map((b) => structuredClone(stripToSummary(b)));
  }

  async getLatestBuildForBranch(branchName: string): Promise<BambooBuildSummary | undefined> {
    const needle = branchName.trim().toLowerCase();
    if (!needle) return undefined;
    const exact = this.builds.find((b) => b.branchName.toLowerCase() === needle);
    if (exact) return structuredClone(stripToSummary(exact));
    const partial = this.builds.find(
      (b) =>
        b.branchName.toLowerCase().includes(needle) || needle.includes(b.branchName.toLowerCase()),
    );
    return partial ? structuredClone(stripToSummary(partial)) : undefined;
  }

  async getBuildDetail(resultKey: string): Promise<BambooBuildDetail | undefined> {
    const found = this.builds.find((b) => b.resultKey === resultKey);
    return found ? structuredClone(found) : undefined;
  }

  async getJobLog(jobResultKey: string, maxLines = 250): Promise<string> {
    const log =
      this.logs[jobResultKey] ??
      `[demo] Build log for ${jobResultKey}\n[demo] All steps completed normally.`;
    return log.split(/\r?\n/).slice(-maxLines).join("\n");
  }

  async triggerBuild(planKey: string): Promise<BambooBuildSummary> {
    const existing = this.builds.find((b) => b.planKey === planKey || b.masterPlanKey === planKey);
    const nextNumber = (existing?.buildNumber ?? 100) + 1;
    const resultKey = `${planKey}-${nextNumber}`;
    const created: BambooBuildDetail = {
      resultKey,
      planKey,
      masterPlanKey: existing?.masterPlanKey ?? planKey,
      planName: existing?.planName ?? planKey,
      projectName: existing?.projectName ?? "Simulation Core",
      branchName: existing?.branchName ?? "main",
      buildNumber: nextNumber,
      state: "Queued",
      lifeCycleState: "Queued",
      buildReason: "Manual build triggered from VS Code (Demo Mode)",
      durationMs: 0,
      startedAt: new Date().toISOString(),
      successfulTestCount: 0,
      failedTestCount: 0,
      skippedTestCount: 0,
      linkedJiraKeys: existing?.linkedJiraKeys ?? [],
      browseUrl: `https://bamboo.internal.example/browse/${resultKey}`,
      stages: [
        {
          name: "Queued Build",
          state: "Queued",
          jobs: [
            {
              key: `${planKey}-JOB1-${nextNumber}`,
              shortKey: "JOB1",
              name: "Waiting for available Bamboo agent",
              state: "Queued",
              durationMs: 0,
              successfulTestCount: 0,
              failedTestCount: 0,
              skippedTestCount: 0,
              failedTests: [],
            },
          ],
        },
      ],
    };
    this.builds.unshift(created);
    return structuredClone(stripToSummary(created));
  }

  async stopBuild(resultKey: string): Promise<void> {
    const target = this.builds.find((b) => b.resultKey === resultKey);
    if (!target) return;
    target.state = "Failed";
    target.lifeCycleState = "Finished";
    target.buildReason = `${target.buildReason} (stopped by user)`;
    target.completedAt = new Date().toISOString();
    for (const stage of target.stages) {
      if (stage.state === "InProgress" || stage.state === "Queued") {
        stage.state = "Failed";
      }
      for (const job of stage.jobs) {
        if (job.state === "InProgress" || job.state === "Queued") {
          job.state = "Failed";
        }
      }
    }
  }

  invalidateCache(): void {
    // No-op in demo mode
  }

  dispose(): void {
    // No-op
  }
}
