import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import type { ConnectionHealthResult } from "@team-ext/atlassian-core";
import * as vscode from "vscode";
import { readSettings, type ProviderBundle } from "../config/settings.js";
import { getAllGitWorkspaceContexts } from "../git/gitContext.js";

const execFileAsync = promisify(execFile);

/** Team extensions and whether this release ships them (unshipped ones are informational). */
const TEAM_EXTENSIONS: ReadonlyArray<{ id: string; shipped: boolean }> = [
  { id: "lukehardwick.engineering-workbench", shipped: true },
  { id: "lukehardwick.team-sim-domain", shipped: false },
  { id: "lukehardwick.team-starter-pack", shipped: false },
];

export interface DoctorCheckResult {
  name: string;
  status: "OK" | "WARN" | "FAIL";
  detail: string;
}

export function formatDoctorReport(
  header: { timestamp: string; vscodeVersion: string; mode: "demo" | "live" },
  sections: Array<{ title: string; checks: DoctorCheckResult[] }>,
): string {
  const lines: string[] = [
    "================================================================",
    " Engineering Workbench — Doctor Diagnostics Report",
    "================================================================",
    `Timestamp: ${header.timestamp}`,
    `VS Code:   ${header.vscodeVersion}`,
    `Mode:      ${header.mode.toUpperCase()}`,
    "",
  ];

  for (const section of sections) {
    lines.push(`## ${section.title}`);
    for (const check of section.checks) {
      lines.push(`  [${check.status.padEnd(4)}] ${check.name}: ${check.detail}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function formatHealthCheck(label: string, res: ConnectionHealthResult): DoctorCheckResult {
  if (res.ok) {
    const user = res.userDisplayName ? ` as ${res.userDisplayName}` : "";
    return {
      name: label,
      status: "OK",
      detail: `Connected${user} (${res.latencyMs} ms)`,
    };
  }
  return {
    name: label,
    status: "FAIL",
    detail: `${res.error ?? "Connection failed"} (${res.latencyMs} ms)`,
  };
}

async function checkGitBinary(): Promise<DoctorCheckResult> {
  try {
    const { stdout } = await execFileAsync("git", ["--version"], { timeout: 3_000 });
    return { name: "Git CLI", status: "OK", detail: stdout.trim() };
  } catch {
    return { name: "Git CLI", status: "FAIL", detail: "git not found on PATH" };
  }
}

async function checkTlsConfig(): Promise<DoctorCheckResult[]> {
  const settings = readSettings();
  const checks: DoctorCheckResult[] = [];

  if (settings.tls.caCertPath) {
    try {
      const content = await fs.readFile(settings.tls.caCertPath, "utf8");
      if (content.includes("-----BEGIN CERTIFICATE-----")) {
        checks.push({
          name: "Corporate CA Bundle",
          status: "OK",
          detail: `Readable PEM at ${settings.tls.caCertPath}`,
        });
      } else {
        checks.push({
          name: "Corporate CA Bundle",
          status: "WARN",
          detail: `File exists at ${settings.tls.caCertPath} but no PEM certificate header found`,
        });
      }
    } catch (err) {
      checks.push({
        name: "Corporate CA Bundle",
        status: "FAIL",
        detail: `Cannot read ${settings.tls.caCertPath}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  } else {
    checks.push({
      name: "Corporate CA Bundle",
      status: "OK",
      detail: "Using system/Node default trust store (engineeringWorkbench.tls.caCertPath not set)",
    });
  }

  checks.push(
    settings.tls.rejectUnauthorized === false
      ? {
          name: "TLS Verification",
          status: "WARN",
          detail: "rejectUnauthorized is false — prefer setting engineeringWorkbench.tls.caCertPath instead",
        }
      : {
          name: "TLS Verification",
          status: "OK",
          detail: "Certificate verification enabled",
        },
  );

  return checks;
}

export async function runEngineeringWorkbenchDoctor(
  bundle: ProviderBundle,
  outputChannel: vscode.OutputChannel,
): Promise<void> {
  const settings = readSettings();

  const sections = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Workbench Doctor: Running diagnostics...",
      cancellable: false,
    },
    async () => {
      const [jiraHealth, bbHealth, bambooHealth, tlsChecks, gitBin, gitContexts] =
        await Promise.all([
          bundle.jira.testConnection(),
          bundle.bitbucket.testConnection(),
          bundle.bamboo.testConnection(),
          checkTlsConfig(),
          checkGitBinary(),
          getAllGitWorkspaceContexts(),
        ]);

      const serviceChecks: DoctorCheckResult[] = [
        formatHealthCheck(
          `Jira (${settings.mode === "live" && settings.jiraBaseUrl ? settings.jiraBaseUrl : "Demo"})`,
          jiraHealth,
        ),
        formatHealthCheck(
          `Bitbucket (${settings.mode === "live" && settings.bitbucketBaseUrl ? settings.bitbucketBaseUrl : "Demo"})`,
          bbHealth,
        ),
        formatHealthCheck(
          `Bamboo (${settings.mode === "live" && settings.bambooBaseUrl ? settings.bambooBaseUrl : "Demo"})`,
          bambooHealth,
        ),
      ];

      for (const warning of bundle.warnings) {
        serviceChecks.push({ name: "Provider Fallback", status: "WARN", detail: warning });
      }

      const gitChecks: DoctorCheckResult[] = [gitBin];
      if (!vscode.workspace.isTrusted) {
        gitChecks.push({
          name: "Workspace Repos",
          status: "WARN",
          detail: "Workspace is in Restricted Mode, so Git checks are skipped. Trust the workspace to enable them.",
        });
      } else if (gitContexts.length === 0) {
        gitChecks.push({
          name: "Workspace Repos",
          status: "WARN",
          detail: "No Git repositories detected in open workspace folders",
        });
      } else {
        for (const ctx of gitContexts) {
          const remoteInfo =
            ctx.projectKey && ctx.repoSlug
              ? `${ctx.projectKey}/${ctx.repoSlug}`
              : "Bitbucket remote not parsed";
          const status: DoctorCheckResult["status"] =
            ctx.isDetached || !ctx.repoSlug ? "WARN" : "OK";
          gitChecks.push({
            name: `Repo '${ctx.folderName}'`,
            status,
            detail: `branch=${ctx.branchName}${ctx.isDirty ? " (dirty)" : ""} · ${remoteInfo}${ctx.jiraKey ? ` · Jira=${ctx.jiraKey}` : ""}`,
          });
        }
      }

      const extChecks: DoctorCheckResult[] = TEAM_EXTENSIONS.map(({ id, shipped }) => {
        const ext = vscode.extensions.getExtension(id);
        if (ext) {
          const version = (ext.packageJSON as { version?: string }).version ?? "unknown";
          return { name: id, status: "OK", detail: `v${version} (${ext.isActive ? "active" : "installed"})` };
        }
        return shipped
          ? { name: id, status: "WARN", detail: "Not installed" }
          : { name: id, status: "OK", detail: "Not installed (optional, not part of this release)" };
      });

      return [
        { title: "Atlassian Services", checks: serviceChecks },
        { title: "TLS & Network", checks: tlsChecks },
        { title: "Git & Workspace Remotes", checks: gitChecks },
        { title: "Team Extensions", checks: extChecks },
      ];
    },
  );

  const report = formatDoctorReport(
    {
      timestamp: new Date().toISOString(),
      vscodeVersion: vscode.version,
      mode: bundle.mode,
    },
    sections,
  );

  outputChannel.clear();
  outputChannel.appendLine(report);
  outputChannel.show(true);

  const allChecks = sections.flatMap((s) => s.checks);
  const failCount = allChecks.filter((c) => c.status === "FAIL").length;
  const warnCount = allChecks.filter((c) => c.status === "WARN").length;

  const summary =
    failCount > 0
      ? `Workbench Doctor: ${failCount} failure(s), ${warnCount} warning(s). See Output panel.`
      : warnCount > 0
        ? `Workbench Doctor: Passed with ${warnCount} warning(s). See Output panel.`
        : "Workbench Doctor: All checks passed.";

  const showFn =
    failCount > 0
      ? vscode.window.showErrorMessage
      : warnCount > 0
        ? vscode.window.showWarningMessage
        : vscode.window.showInformationMessage;

  const choice = await showFn(summary, "Copy Report");
  if (choice === "Copy Report") {
    await vscode.env.clipboard.writeText(report);
    vscode.window.showInformationMessage("Copied Workbench Doctor report to clipboard.");
  }
}
