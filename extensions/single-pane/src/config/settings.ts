import {
  BambooServerProvider,
  BitbucketServerProvider,
  JiraServerProvider,
  type AuthConfig,
  type BambooProvider,
  type BitbucketProvider,
  type JiraProvider,
  type TlsOptions,
} from "@team-ext/atlassian-core";
import * as vscode from "vscode";

type MockProvidersModule = typeof import("../mocks.js");

let mockProvidersPromise: Promise<MockProvidersModule> | undefined;

function loadMockProviders(): Promise<MockProvidersModule> {
  if (!mockProvidersPromise) {
    // Loaded lazily from the sibling dist/mocks.js chunk so Live mode avoids parsing demo fixtures
    const chunkPath = "./mocks.js";
    mockProvidersPromise = import(chunkPath) as Promise<MockProvidersModule>;
  }
  return mockProvidersPromise;
}

export const SECRET_KEYS = {
  jiraSecret: "engineeringWorkbench.jira.secret",
  bitbucketSecret: "engineeringWorkbench.bitbucket.secret",
  bambooSecret: "engineeringWorkbench.bamboo.secret",
} as const;

export type HubMode = "demo" | "live";
export type SimpleAuthType = "pat" | "basic" | "cookie";

export interface EngineeringWorkbenchSettings {
  mode: HubMode;
  jiraBaseUrl: string;
  jiraAuthType: SimpleAuthType;
  jiraUsername: string;
  jiraJql: string;
  jiraGroupBy: "flat" | "status" | "epic";
  jiraPinnedCreateFields: string[];
  bitbucketBaseUrl: string;
  bitbucketAuthType: SimpleAuthType;
  bitbucketUsername: string;
  confirmApprove: boolean;
  bitbucketDefaultReviewers: Record<string, string[]>;
  bambooBaseUrl: string;
  bambooAuthType: SimpleAuthType;
  bambooUsername: string;
  bambooPinnedPlans: string[];
  confirmBuildActions: boolean;
  bambooNotifyOnBuildFinish: boolean;
  refreshIntervalMinutes: number;
  tls: TlsOptions;
  hoverEnabled: boolean;
}

export function readSettings(): EngineeringWorkbenchSettings {
  const cfg = vscode.workspace.getConfiguration("engineeringWorkbench");
  const caCertPath = cfg.get<string>("tls.caCertPath", "").trim();
  return {
    mode: cfg.get<HubMode>("mode", "demo"),
    jiraBaseUrl: cfg.get<string>("jira.baseUrl", "").trim(),
    jiraAuthType: cfg.get<SimpleAuthType>("jira.authType", "pat"),
    jiraUsername: cfg.get<string>("jira.username", "").trim(),
    jiraJql: cfg.get<string>(
      "jira.jql",
      "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC",
    ),
    jiraGroupBy: cfg.get<"flat" | "status" | "epic">("jira.groupBy", "flat"),
    jiraPinnedCreateFields: cfg.get<string[]>("jira.pinnedCreateFields", [
      "Acceptance Criteria",
      "Story Points",
    ]),
    bitbucketBaseUrl: cfg.get<string>("bitbucket.baseUrl", "").trim(),
    bitbucketAuthType: cfg.get<SimpleAuthType>("bitbucket.authType", "pat"),
    bitbucketUsername: cfg.get<string>("bitbucket.username", "").trim(),
    confirmApprove: cfg.get<boolean>("bitbucket.confirmApprove", true),
    bitbucketDefaultReviewers: cfg.get<Record<string, string[]>>(
      "bitbucket.defaultReviewers",
      {},
    ),
    bambooBaseUrl: cfg.get<string>("bamboo.baseUrl", "").trim(),
    bambooAuthType: cfg.get<SimpleAuthType>("bamboo.authType", "pat"),
    bambooUsername: cfg.get<string>("bamboo.username", "").trim(),
    bambooPinnedPlans: cfg.get<string[]>("bamboo.pinnedPlans", []),
    confirmBuildActions: cfg.get<boolean>("bamboo.confirmBuildActions", true),
    bambooNotifyOnBuildFinish: cfg.get<boolean>("bamboo.notifyOnBuildFinish", true),
    refreshIntervalMinutes: Math.max(0, cfg.get<number>("refreshIntervalMinutes", 5)),
    tls: {
      caCertPath: caCertPath || undefined,
      rejectUnauthorized: cfg.get<boolean>("tls.rejectUnauthorized", true),
    },
    hoverEnabled: cfg.get<boolean>("hover.enabled", true),
  };
}

function buildAuth(type: SimpleAuthType, secret: string, username: string): AuthConfig {
  switch (type) {
    case "basic":
      return { type: "basic", username, password: secret };
    case "cookie":
      return { type: "cookie", cookie: secret };
    case "pat":
    default:
      return { type: "pat", token: secret };
  }
}

export interface ProviderBundle {
  mode: HubMode;
  jira: JiraProvider;
  bitbucket: BitbucketProvider;
  bamboo: BambooProvider;
  warnings: string[];
  dispose(): void;
}

export async function createProviders(secrets: vscode.SecretStorage): Promise<ProviderBundle> {
  const settings = readSettings();
  const warnings: string[] = [];

  if (settings.mode === "demo") {
    const { MockJiraProvider, MockBitbucketProvider, MockBambooProvider } =
      await loadMockProviders();
    const jira = new MockJiraProvider();
    const bitbucket = new MockBitbucketProvider();
    const bamboo = new MockBambooProvider();
    return {
      mode: "demo",
      jira,
      bitbucket,
      bamboo,
      warnings,
      dispose: () => {
        jira.dispose();
        bitbucket.dispose();
        bamboo.dispose();
      },
    };
  }

  const [jiraSecret, bitbucketSecret, bambooSecret] = await Promise.all([
    secrets.get(SECRET_KEYS.jiraSecret),
    secrets.get(SECRET_KEYS.bitbucketSecret),
    secrets.get(SECRET_KEYS.bambooSecret),
  ]);

  let jira: JiraProvider;
  if (settings.jiraBaseUrl && jiraSecret) {
    try {
      jira = new JiraServerProvider({
        baseUrl: settings.jiraBaseUrl,
        auth: buildAuth(settings.jiraAuthType, jiraSecret, settings.jiraUsername),
        tls: settings.tls,
      });
    } catch (err) {
      warnings.push(
        `Jira live configuration invalid (${err instanceof Error ? err.message : String(err)}) — falling back to Demo provider for Jira.`,
      );
      const { MockJiraProvider } = await loadMockProviders();
      jira = new MockJiraProvider();
    }
  } else {
    warnings.push("Jira live credentials incomplete — falling back to Demo provider for Jira.");
    const { MockJiraProvider } = await loadMockProviders();
    jira = new MockJiraProvider();
  }

  let bitbucket: BitbucketProvider;
  if (settings.bitbucketBaseUrl && bitbucketSecret) {
    try {
      bitbucket = new BitbucketServerProvider(
        {
          baseUrl: settings.bitbucketBaseUrl,
          auth: buildAuth(settings.bitbucketAuthType, bitbucketSecret, settings.bitbucketUsername),
          tls: settings.tls,
        },
        settings.bitbucketUsername || undefined,
      );
    } catch (err) {
      warnings.push(
        `Bitbucket live configuration invalid (${err instanceof Error ? err.message : String(err)}) — falling back to Demo provider for Bitbucket.`,
      );
      const { MockBitbucketProvider } = await loadMockProviders();
      bitbucket = new MockBitbucketProvider();
    }
  } else {
    warnings.push(
      "Bitbucket live credentials incomplete — falling back to Demo provider for Bitbucket.",
    );
    const { MockBitbucketProvider } = await loadMockProviders();
    bitbucket = new MockBitbucketProvider();
  }

  let bamboo: BambooProvider;
  if (settings.bambooBaseUrl && bambooSecret) {
    try {
      bamboo = new BambooServerProvider({
        baseUrl: settings.bambooBaseUrl,
        auth: buildAuth(settings.bambooAuthType, bambooSecret, settings.bambooUsername),
        tls: settings.tls,
      });
    } catch (err) {
      warnings.push(
        `Bamboo live configuration invalid (${err instanceof Error ? err.message : String(err)}) — falling back to Demo provider for Bamboo.`,
      );
      const { MockBambooProvider } = await loadMockProviders();
      bamboo = new MockBambooProvider();
    }
  } else {
    if (settings.bambooBaseUrl) {
      warnings.push(
        "Bamboo live credentials incomplete — falling back to Demo provider for Bamboo.",
      );
    }
    const { MockBambooProvider } = await loadMockProviders();
    bamboo = new MockBambooProvider();
  }

  return {
    mode: "live",
    jira,
    bitbucket,
    bamboo,
    warnings,
    dispose: () => {
      jira.dispose();
      bitbucket.dispose();
      bamboo.dispose();
    },
  };
}
