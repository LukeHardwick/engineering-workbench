import assert from "node:assert/strict";
import * as path from "node:path";
import * as vscode from "vscode";

async function waitFor<T>(
  predicate: () => Promise<T | undefined> | T | undefined,
  timeoutMs = 10000,
  intervalMs = 150,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  const poll = async (): Promise<T> => {
    const result = await predicate();
    if (result !== undefined) return result;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
    return poll();
  };
  return poll();
}

export async function run(): Promise<void> {
  const samplesRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(samplesRoot, "Expected samples workspace folder to be open");

  // 1. Verify both extensions are loaded and activate cleanly
  const singlePane = vscode.extensions.getExtension("lukehardwick.engineering-workbench");
  const simDomain = vscode.extensions.getExtension("lukehardwick.team-sim-domain");
  assert.ok(singlePane, "lukehardwick.engineering-workbench should be loaded");
  assert.ok(simDomain, "lukehardwick.team-sim-domain should be loaded");

  await singlePane.activate();
  await simDomain.activate();

  // 2. Verify IDL DocumentSymbolProvider & HoverProvider
  const idlUri = vscode.Uri.file(path.join(samplesRoot, "sim_entities.idl"));
  const idlDoc = await vscode.workspace.openTextDocument(idlUri);
  await vscode.window.showTextDocument(idlDoc);

  const symbols = await waitFor(async () => {
    const list = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      "vscode.executeDocumentSymbolProvider",
      idlUri,
    );
    return Array.isArray(list) && list.length >= 3 ? list : undefined;
  });
  const symbolNames = symbols.map((s) => s.name);
  assert.ok(symbolNames.includes("EntityState"), `Expected EntityState symbol, got ${symbolNames.join(", ")}`);
  assert.ok(symbolNames.includes("ForceId"), `Expected ForceId symbol, got ${symbolNames.join(", ")}`);

  const forceLine = idlDoc
    .getText()
    .split(/\r?\n/)
    .findIndex((line) => line.includes("ForceId force;"));
  assert.ok(forceLine >= 0, "Expected to locate ForceId field in sim_entities.idl");
  const forceCol = idlDoc.lineAt(forceLine).text.indexOf("ForceId");
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    "vscode.executeHoverProvider",
    idlUri,
    new vscode.Position(forceLine, forceCol + 2),
  );
  assert.ok(Array.isArray(hovers) && hovers.length > 0, "Expected hover result on ForceId");

  // 3. Verify real workspace diagnostics in VS Code's Problems panel
  await vscode.commands.executeCommand("simDomain.refresh");

  const fomDiagUri = vscode.Uri.file(
    path.join(samplesRoot, "fom", "RPR-CustomExtension_Test.xml"),
  );
  const fomDiags = await waitFor(() => {
    const d = vscode.languages.getDiagnostics(fomDiagUri);
    return d.length >= 3 ? d : undefined;
  });
  const fomCodes = new Set(fomDiags.map((d) => String(d.code)));
  assert.ok(fomCodes.has("fom.invalidSharing"));
  assert.ok(fomCodes.has("fom.duplicateAttribute"));
  assert.ok(fomCodes.has("fom.unknownDataType"));

  const qosDiagUri = vscode.Uri.file(path.join(samplesRoot, "qos", "qos_diagnostics_test.xml"));
  const qosDiags = await waitFor(() => {
    const d = vscode.languages.getDiagnostics(qosDiagUri);
    return d.length >= 6 ? d : undefined;
  });
  const qosCodes = new Set(qosDiags.map((d) => String(d.code)));
  assert.ok(qosCodes.has("qos.durabilityWithBestEffort"));
  assert.ok(qosCodes.has("qos.resourceLimitsInconsistent"));
  assert.ok(qosCodes.has("qos.depthExceedsResourceLimits"));
  assert.ok(qosCodes.has("qos.deadlineLessThanFilter"));
  assert.ok(qosCodes.has("qos.rxoMismatch"));
  assert.ok(qosCodes.has("qos.invalidReliability"));

  // Clean files must have 0 diagnostics
  const cleanFomUri = vscode.Uri.file(path.join(samplesRoot, "fom", "RPR-Foundation_v2.0.xml"));
  const cleanQosUri = vscode.Uri.file(path.join(samplesRoot, "qos", "rti_telemetry_qos.xml"));
  const cleanXmlTypesUri = vscode.Uri.file(
    path.join(samplesRoot, "dds-xml", "sim_radar_topics.xml"),
  );
  assert.equal(vscode.languages.getDiagnostics(cleanFomUri).length, 0);
  assert.equal(vscode.languages.getDiagnostics(cleanQosUri).length, 0);
  assert.equal(vscode.languages.getDiagnostics(cleanXmlTypesUri).length, 0);

  // 4. Verify key commands execute cleanly without throwing
  await vscode.commands.executeCommand("simDomain.openInspector");
  await vscode.commands.executeCommand("engineeringWorkbench.openBoard");

  // 5. Verify the Needs Attention inbox commands are registered and run against demo data
  const commands = await vscode.commands.getCommands(true);
  for (const cmd of [
    "engineeringWorkbench.inbox.whatsNext",
    "engineeringWorkbench.inbox.refresh",
    "engineeringWorkbench.inbox.markAllRead",
    "engineeringWorkbench.inbox.markDone",
    "engineeringWorkbench.inbox.snooze",
    "engineeringWorkbench.inbox.restoreHidden",
    "engineeringWorkbench.inbox.open",
    "engineeringWorkbench.openWorkbench",
  ]) {
    assert.ok(commands.includes(cmd), `Expected command ${cmd} to be registered`);
  }
  await vscode.commands.executeCommand("engineeringWorkbench.inbox.refresh");
  await vscode.commands.executeCommand("engineeringWorkbench.inbox.markAllRead");
  await vscode.commands.executeCommand("engineeringWorkbench.inbox.restoreHidden");
  await vscode.commands.executeCommand("engineeringWorkbench.inbox.open", "pr:SIM/hla-cpp-bridge#412");
  await vscode.commands.executeCommand("engineeringWorkbench.openWorkbench");

  // 5b. Single pane: the sidebar is the inbox only, and every detail opens inside the
  //     one Workbench tab rather than a separate editor panel.
  const contributedViews =
    (singlePane.packageJSON as { contributes?: { views?: Record<string, Array<{ id: string }>> } }).contributes?.views ?? {};
  assert.deepEqual(
    Object.values(contributedViews).flat().map((v) => v.id),
    ["engineeringWorkbench.inbox"],
    "Sidebar should contribute only the Needs Attention inbox",
  );
  await vscode.commands.executeCommand("engineeringWorkbench.openIssue", "SIM-142");
  await vscode.commands.executeCommand("engineeringWorkbench.openPr", "SIM", "hla-cpp-bridge", 412);
  await vscode.commands.executeCommand("engineeringWorkbench.openBoard");
  const webviewTabs = vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .filter((t) => t.input instanceof vscode.TabInputWebview)
    .map((t) => (t.input as vscode.TabInputWebview).viewType);
  const engineeringWorkbenchTabs = webviewTabs.filter((v) => v.includes("engineeringWorkbench."));
  assert.equal(engineeringWorkbenchTabs.length, 1, `Expected one Engineering Workbench webview tab, got: ${engineeringWorkbenchTabs.join(", ")}`);
  assert.ok(engineeringWorkbenchTabs[0]?.endsWith("engineeringWorkbench.workbench"), `Expected the Workbench tab, got ${engineeringWorkbenchTabs[0]}`);

  // 6. Regression guard: Bitbucket inline comment menu must NOT use group: "inline"
  //    (which duplicates the collapsed reply bar button next to "Reply...") and must
  //    expose both Comment and Task actions.
  const pkgJson = singlePane.packageJSON as {
    contributes?: {
      menus?: {
        "comments/commentThread/context"?: Array<{
          command: string;
          group?: string;
          when?: string;
        }>;
      };
    };
  };
  const commentMenus = pkgJson.contributes?.menus?.["comments/commentThread/context"] ?? [];
  const menuCommands = new Set(commentMenus.map((m) => m.command));
  assert.ok(
    menuCommands.has("engineeringWorkbench.createPrInlineComment"),
    "Expected engineeringWorkbench.createPrInlineComment in comments/commentThread/context",
  );
  assert.ok(
    menuCommands.has("engineeringWorkbench.createPrInlineTask"),
    "Expected engineeringWorkbench.createPrInlineTask in comments/commentThread/context",
  );
  for (const entry of commentMenus) {
    assert.notEqual(
      entry.group,
      "inline",
      `comments/commentThread/context entry '${entry.command}' must not use group='inline' (duplicates collapsed reply button)`,
    );
  }

  const allCommands = await vscode.commands.getCommands(true);
  assert.ok(allCommands.includes("engineeringWorkbench.createPrInlineComment"));
  assert.ok(allCommands.includes("engineeringWorkbench.createPrInlineTask"));
  assert.ok(allCommands.includes("engineeringWorkbench.doctor"));

  // Open a virtual Bitbucket PR diff document (PR #412 has Jordan's inline Task on ObjectRegistry.cpp)
  const bbDiffUri = vscode.Uri.from({
    scheme: "engineering-workbench-bb",
    path: "/SIM/hla-cpp-bridge/src/ambassador/ObjectRegistry.cpp",
    query: "ref=bugfix%2FSIM-151-null-object-handle&empty=0&prId=412&side=head",
  });
  const bbDoc = await vscode.workspace.openTextDocument(bbDiffUri);
  await vscode.window.showTextDocument(bbDoc);
  assert.ok(bbDoc.getText().length > 0, "Expected virtual Bitbucket diff document content");

  console.log("All VS Code Extension Host E2E assertions passed!");
}
