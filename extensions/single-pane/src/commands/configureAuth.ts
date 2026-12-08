import * as vscode from "vscode";
import {
  createProviders,
  readSettings,
  SECRET_KEYS,
  type SimpleAuthType,
} from "../config/settings.js";

export async function runConfigureConnectionWizard(
  secrets: vscode.SecretStorage,
  onReload: () => Promise<void>,
): Promise<void> {
  const current = readSettings();
  const cfg = vscode.workspace.getConfiguration("engineeringWorkbench");

  const modePick = await vscode.window.showQuickPick(
    [
      {
        label: "$(beaker) Demo Mode (Offline Simulation Sample Data)",
        description: current.mode === "demo" ? "Current" : undefined,
        mode: "demo" as const,
      },
      {
        label: "$(server) Live Servers (Jira, Bitbucket & Bamboo Server/DC)",
        description: current.mode === "live" ? "Current" : undefined,
        mode: "live" as const,
      },
      {
        label: "$(pulse) Test Current Connection",
        mode: "test" as const,
      },
    ],
    { placeHolder: "Select Engineering Workbench mode or test your current connection" },
  );

  if (!modePick) return;

  if (modePick.mode === "demo") {
    await cfg.update("mode", "demo", vscode.ConfigurationTarget.Global);
    await onReload();
    vscode.window.showInformationMessage("Engineering Workbench switched to Demo Mode.");
    return;
  }

  if (modePick.mode === "live") {
    const jiraUrl = await vscode.window.showInputBox({
      prompt: "Jira Server / Data Center base URL",
      placeHolder: "https://jira.internal.company",
      value: current.jiraBaseUrl,
    });
    if (jiraUrl === undefined) return;

    const jiraAuth = await vscode.window.showQuickPick(
      [
        { label: "pat", description: "Personal Access Token (Recommended)" },
        { label: "basic", description: "Username + Password / Token" },
        { label: "cookie", description: "Session Cookie (SSO fallback)" },
      ],
      { placeHolder: "Select Jira authentication method" },
    );
    if (!jiraAuth) return;

    let jiraUsername = current.jiraUsername;
    if (jiraAuth.label === "basic") {
      const enteredJiraUser = await vscode.window.showInputBox({
        prompt: "Jira username (required for Basic Auth)",
        value: current.jiraUsername,
      });
      if (enteredJiraUser === undefined) return;
      jiraUsername = enteredJiraUser.trim();
    }

    const jiraSecret = await vscode.window.showInputBox({
      prompt: `Enter Jira ${jiraAuth.label.toUpperCase()} secret (stored in OS Keychain / Credential Manager)`,
      password: true,
    });
    if (jiraSecret === undefined) return;

    const bbUrl = await vscode.window.showInputBox({
      prompt: "Bitbucket Server / Data Center base URL",
      placeHolder: "https://bitbucket.internal.company",
      value: current.bitbucketBaseUrl,
    });
    if (bbUrl === undefined) return;

    const bbAuth = await vscode.window.showQuickPick(
      [
        { label: "pat", description: "Personal Access Token (Recommended)" },
        { label: "basic", description: "Username + Password / Token" },
        { label: "cookie", description: "Session Cookie (SSO fallback)" },
      ],
      { placeHolder: "Select Bitbucket authentication method" },
    );
    if (!bbAuth) return;

    const bbUsername = await vscode.window.showInputBox({
      prompt: "Bitbucket username (needed for Approve / Needs Work actions)",
      value: current.bitbucketUsername,
    });
    if (bbUsername === undefined) return;

    const bbSecret = await vscode.window.showInputBox({
      prompt: `Enter Bitbucket ${bbAuth.label.toUpperCase()} secret (stored in OS Keychain / Credential Manager)`,
      password: true,
    });
    if (bbSecret === undefined) return;

    const bambooUrl = await vscode.window.showInputBox({
      prompt: "Bamboo 8.x/9.x+ Server / Data Center base URL (optional — leave blank to skip)",
      placeHolder: "https://bamboo.internal.company",
      value: current.bambooBaseUrl,
    });
    if (bambooUrl === undefined) return;

    let bambooAuthType: SimpleAuthType = current.bambooAuthType;
    let bambooUsername = current.bambooUsername;
    let bambooSecret = "";
    if (bambooUrl.trim()) {
      const bambooAuth = await vscode.window.showQuickPick(
        [
          { label: "pat", description: "Personal Access Token (Recommended — Bamboo 8.x/9.x+)" },
          { label: "basic", description: "Username + Password" },
          { label: "cookie", description: "Session Cookie (SSO fallback)" },
        ],
        { placeHolder: "Select Bamboo authentication method" },
      );
      if (!bambooAuth) return;
      bambooAuthType = bambooAuth.label as SimpleAuthType;

      if (bambooAuthType === "basic") {
        const enteredBambooUser = await vscode.window.showInputBox({
          prompt: "Bamboo username (required for Basic Auth)",
          value: current.bambooUsername,
        });
        if (enteredBambooUser === undefined) return;
        bambooUsername = enteredBambooUser.trim();
      }

      const enteredBambooSecret = await vscode.window.showInputBox({
        prompt: `Enter Bamboo ${bambooAuth.label.toUpperCase()} secret (stored in OS Keychain / Credential Manager)`,
        password: true,
      });
      if (enteredBambooSecret === undefined) return;
      bambooSecret = enteredBambooSecret;
    }

    await Promise.all([
      cfg.update("mode", "live", vscode.ConfigurationTarget.Global),
      cfg.update("jira.baseUrl", jiraUrl.trim(), vscode.ConfigurationTarget.Global),
      cfg.update("jira.authType", jiraAuth.label as SimpleAuthType, vscode.ConfigurationTarget.Global),
      cfg.update("jira.username", jiraUsername, vscode.ConfigurationTarget.Global),
      cfg.update("bitbucket.baseUrl", bbUrl.trim(), vscode.ConfigurationTarget.Global),
      cfg.update("bitbucket.authType", bbAuth.label as SimpleAuthType, vscode.ConfigurationTarget.Global),
      cfg.update("bitbucket.username", bbUsername.trim(), vscode.ConfigurationTarget.Global),
      cfg.update("bamboo.baseUrl", bambooUrl.trim(), vscode.ConfigurationTarget.Global),
      cfg.update("bamboo.authType", bambooAuthType, vscode.ConfigurationTarget.Global),
      cfg.update("bamboo.username", bambooUsername, vscode.ConfigurationTarget.Global),
      jiraSecret ? secrets.store(SECRET_KEYS.jiraSecret, jiraSecret) : Promise.resolve(),
      bbSecret ? secrets.store(SECRET_KEYS.bitbucketSecret, bbSecret) : Promise.resolve(),
      bambooSecret ? secrets.store(SECRET_KEYS.bambooSecret, bambooSecret) : Promise.resolve(),
    ]);

    await onReload();
  }

  // Test connection
  const testBundle = await createProviders(secrets);
  try {
    const [jiraRes, bbRes, bambooRes] = await Promise.all([
      testBundle.jira.testConnection(),
      testBundle.bitbucket.testConnection(),
      testBundle.bamboo.testConnection(),
    ]);
    const summary = [
      `Jira: ${jiraRes.ok ? `OK (${jiraRes.latencyMs}ms${jiraRes.userDisplayName ? `, ${jiraRes.userDisplayName}` : ""})` : `FAILED (${jiraRes.error})`}`,
      `Bitbucket: ${bbRes.ok ? `OK (${bbRes.latencyMs}ms)` : `FAILED (${bbRes.error})`}`,
      `Bamboo: ${bambooRes.ok ? `OK (${bambooRes.latencyMs}ms)` : `FAILED (${bambooRes.error})`}`,
    ].join(" | ");

    if (jiraRes.ok && bbRes.ok && bambooRes.ok) {
      vscode.window.showInformationMessage(`Engineering Workbench Connection Test — ${summary}`);
    } else {
      vscode.window.showWarningMessage(`Engineering Workbench Connection Test — ${summary}`);
    }
  } finally {
    testBundle.dispose();
  }
}
