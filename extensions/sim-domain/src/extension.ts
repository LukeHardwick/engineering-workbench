import * as vscode from "vscode";
import { mergeFomModules, parseHlaFomXml } from "./core/fomParser.js";
import { parseIdl } from "./core/idlParser.js";
import { parseDdsQosXml } from "./core/qosValidator.js";
import type {
  DomainDiagnostic,
  FomDataType,
  IdlSymbol,
  ParsedFomFile,
  ParsedIdlFile,
  ParsedQosFile,
  WorkspaceSimSnapshot,
} from "./shared/types.js";
import { SimInspectorPanel } from "./views/inspectorPanel.js";
import { DdsTreeProvider, FomTreeProvider } from "./views/simTreeProviders.js";

const EXCLUDE_GLOB = "**/{node_modules,dist,dist-test,build,target,bin,obj,.git}/**";

function toVsCodeSeverity(s: DomainDiagnostic["severity"]): vscode.DiagnosticSeverity {
  switch (s) {
    case "error":
      return vscode.DiagnosticSeverity.Error;
    case "warning":
      return vscode.DiagnosticSeverity.Warning;
    case "info":
      return vscode.DiagnosticSeverity.Information;
  }
}

function toVsCodeDiagnostics(items: readonly DomainDiagnostic[]): vscode.Diagnostic[] {
  return items.map((d) => {
    const start = new vscode.Position(d.line, d.column);
    const end = new vscode.Position(d.line, d.endColumn ?? d.column + 1);
    const diag = new vscode.Diagnostic(new vscode.Range(start, end), d.message, toVsCodeSeverity(d.severity));
    diag.source = "sim-domain";
    diag.code = d.code;
    return diag;
  });
}

function looksLikeDdsQos(text: string): boolean {
  const head = text.slice(0, 16384);
  return /<\s*(?:[A-Za-z_][\w-]*:)?dds\b/.test(head);
}

function looksLikeHlaFom(text: string): boolean {
  const head = text.slice(0, 16384);
  return /<\s*(?:[A-Za-z_][\w-]*:)?objectModel\b/.test(head);
}

function getWarnUnbounded(): boolean {
  return vscode.workspace.getConfiguration("simDomain").get<boolean>("idl.warnUnbounded", true);
}

async function revealLocation(filePath: string, line: number, column = 0): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  const pos = new vscode.Position(Math.max(0, line), Math.max(0, column));
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
}

export function activate(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection("sim-domain");
  const ddsTree = new DdsTreeProvider();
  const fomTree = new FomTreeProvider();

  let idlByPath = new Map<string, ParsedIdlFile>();
  let qosByPath = new Map<string, ParsedQosFile>();
  let fomByPath = new Map<string, ParsedFomFile>();
  let activeScan: Promise<WorkspaceSimSnapshot> | undefined;
  let hasScanned = false;
  let scanSeq = 0;

  const buildSnapshot = (initialTab?: "fom" | "dds"): WorkspaceSimSnapshot => {
    const idlFiles = [...idlByPath.values()].toSorted((a, b) =>
      a.filePath.localeCompare(b.filePath),
    );
    const qosFiles = [...qosByPath.values()].toSorted((a, b) =>
      a.filePath.localeCompare(b.filePath),
    );
    const fomFiles = [...fomByPath.values()].toSorted((a, b) =>
      a.filePath.localeCompare(b.filePath),
    );
    const merged = mergeFomModules(fomFiles);
    return {
      idlFiles,
      qosFiles,
      fomFiles,
      mergedObjects: merged.objectClasses,
      mergedInteractions: merged.interactionClasses,
      mergedDataTypes: merged.dataTypes,
      initialTab,
    };
  };

  const syncViewsAndContext = (): void => {
    const snap = buildSnapshot();
    ddsTree.update(snap.idlFiles, snap.qosFiles);
    fomTree.update(snap.fomFiles, snap.mergedObjects, snap.mergedInteractions);
    void vscode.commands.executeCommand(
      "setContext",
      "simDomain.hasDdsFiles",
      snap.idlFiles.length > 0 || snap.qosFiles.length > 0,
    );
    void vscode.commands.executeCommand(
      "setContext",
      "simDomain.hasFomFiles",
      snap.fomFiles.length > 0,
    );
    inspectorPanel.updateSnapshot(snap);
  };

  const collectKnownIdlTypes = (excludePath?: string): Set<string> => {
    const known = new Set<string>();
    for (const file of idlByPath.values()) {
      if (excludePath && file.filePath === excludePath) continue;
      for (const sym of file.symbols) {
        if (sym.kind !== "module" && sym.kind !== "const") {
          known.add(sym.name);
          known.add(sym.qualifiedName);
        }
      }
    }
    return known;
  };

  const collectKnownFomTypes = (excludePath?: string): Set<string> => {
    const known = new Set<string>();
    for (const file of fomByPath.values()) {
      if (excludePath && file.filePath === excludePath) continue;
      for (const dt of file.dataTypes) {
        known.add(dt.name);
      }
    }
    return known;
  };

  const parseDocument = (uri: vscode.Uri, text: string): void => {
    const filePath = uri.fsPath;
    if (filePath.endsWith(".idl")) {
      const parsed = parseIdl(text, filePath, {
        warnUnbounded: getWarnUnbounded(),
        knownExternalTypes: collectKnownIdlTypes(filePath),
      });
      idlByPath.set(filePath, parsed);
      diagnostics.set(uri, toVsCodeDiagnostics(parsed.diagnostics));
      return;
    }

    if (filePath.endsWith(".xml")) {
      if (looksLikeDdsQos(text)) {
        const parsed = parseDdsQosXml(text, filePath);
        qosByPath.set(filePath, parsed);
        fomByPath.delete(filePath);
        diagnostics.set(uri, toVsCodeDiagnostics(parsed.diagnostics));
        return;
      }
      if (looksLikeHlaFom(text)) {
        const parsed = parseHlaFomXml(text, filePath, collectKnownFomTypes(filePath));
        fomByPath.set(filePath, parsed);
        qosByPath.delete(filePath);
        diagnostics.set(uri, toVsCodeDiagnostics(parsed.diagnostics));
        return;
      }
      // No longer a DDS QoS or HLA FOM file
      if (qosByPath.delete(filePath) || fomByPath.delete(filePath)) {
        diagnostics.delete(uri);
      }
    }
  };

  const scanWorkspace = (): Promise<WorkspaceSimSnapshot> => {
    const mySeq = ++scanSeq;
    const run = (async (): Promise<WorkspaceSimSnapshot> => {
      const nextIdl = new Map<string, ParsedIdlFile>();
      const nextQos = new Map<string, ParsedQosFile>();
      const nextFom = new Map<string, ParsedFomFile>();
      const nextDiags: Array<[vscode.Uri, vscode.Diagnostic[]]> = [];

      const [idlUris, xmlUris] = await Promise.all([
        vscode.workspace.findFiles("**/*.idl", EXCLUDE_GLOB, 200),
        vscode.workspace.findFiles("**/*.xml", EXCLUDE_GLOB, 300),
      ]);

      const decoder = new TextDecoder("utf-8");

      const readUtf8 = async (
        uri: vscode.Uri,
      ): Promise<{ uri: vscode.Uri; text: string } | undefined> => {
        try {
          const bytes = await vscode.workspace.fs.readFile(uri);
          return { uri, text: decoder.decode(bytes) };
        } catch {
          return undefined;
        }
      };

      // First pass for IDL so cross-file types resolve cleanly
      const idlRaw = (await Promise.all(idlUris.map(readUtf8))).filter(
        (entry): entry is { uri: vscode.Uri; text: string } => entry !== undefined,
      );
      const allIdlTypes = new Set<string>();
      for (const { uri, text } of idlRaw) {
        const initial = parseIdl(text, uri.fsPath, { warnUnbounded: getWarnUnbounded() });
        for (const sym of initial.symbols) {
          if (sym.kind !== "module" && sym.kind !== "const") {
            allIdlTypes.add(sym.name);
            allIdlTypes.add(sym.qualifiedName);
          }
        }
      }
      for (const { uri, text } of idlRaw) {
        const parsed = parseIdl(text, uri.fsPath, {
          warnUnbounded: getWarnUnbounded(),
          knownExternalTypes: allIdlTypes,
        });
        nextIdl.set(uri.fsPath, parsed);
        nextDiags.push([uri, toVsCodeDiagnostics(parsed.diagnostics)]);
      }

      // First pass for XML (QoS + FOM)
      const xmlRaw = (await Promise.all(xmlUris.map(readUtf8))).filter(
        (entry): entry is { uri: vscode.Uri; text: string } => entry !== undefined,
      );
      const fomRaw: Array<{ uri: vscode.Uri; text: string }> = [];
      const allFomTypes = new Set<string>();
      for (const { uri, text } of xmlRaw) {
        if (looksLikeDdsQos(text)) {
          const parsed = parseDdsQosXml(text, uri.fsPath);
          nextQos.set(uri.fsPath, parsed);
          nextDiags.push([uri, toVsCodeDiagnostics(parsed.diagnostics)]);
        } else if (looksLikeHlaFom(text)) {
          fomRaw.push({ uri, text });
          const initial = parseHlaFomXml(text, uri.fsPath);
          for (const dt of initial.dataTypes) allFomTypes.add(dt.name);
        }
      }
      for (const { uri, text } of fomRaw) {
        const parsed = parseHlaFomXml(text, uri.fsPath, allFomTypes);
        nextFom.set(uri.fsPath, parsed);
        nextDiags.push([uri, toVsCodeDiagnostics(parsed.diagnostics)]);
      }

      // Commit atomically only if no newer scan superseded this one
      if (mySeq === scanSeq) {
        idlByPath = nextIdl;
        qosByPath = nextQos;
        fomByPath = nextFom;
        diagnostics.clear();
        for (const [uri, diags] of nextDiags) {
          diagnostics.set(uri, diags);
        }
        hasScanned = true;
        syncViewsAndContext();
      }
      return buildSnapshot();
    })();

    activeScan = run;
    void run.finally(() => {
      if (activeScan === run) activeScan = undefined;
    });
    return run;
  };

  const inspectorPanel = new SimInspectorPanel(
    context.extensionUri,
    scanWorkspace,
    revealLocation,
  );

  // Register TreeViews in shared Engineering Workbench container
  context.subscriptions.push(
    diagnostics,
    inspectorPanel,
    vscode.window.registerTreeDataProvider("simDomain.dds", ddsTree),
    vscode.window.registerTreeDataProvider("simDomain.fom", fomTree),
  );

  // Commands
  context.subscriptions.push(
    vscode.commands.registerCommand("simDomain.refresh", async () => {
      await scanWorkspace();
    }),
    vscode.commands.registerCommand("simDomain.openInspector", async () => {
      const snap = activeScan
        ? await activeScan
        : hasScanned
          ? buildSnapshot()
          : await scanWorkspace();
      const initialTab =
        snap.fomFiles.length === 0 && (snap.idlFiles.length > 0 || snap.qosFiles.length > 0)
          ? "dds"
          : "fom";
      inspectorPanel.show({ ...snap, initialTab });
    }),
    vscode.commands.registerCommand("simDomain.validateWorkspace", async () => {
      const snap = await scanWorkspace();
      const totalErrors =
        snap.idlFiles.reduce((n, f) => n + f.diagnostics.filter((d) => d.severity === "error").length, 0) +
        snap.qosFiles.reduce((n, f) => n + f.diagnostics.filter((d) => d.severity === "error").length, 0) +
        snap.fomFiles.reduce((n, f) => n + f.diagnostics.filter((d) => d.severity === "error").length, 0);
      const totalWarnings =
        snap.idlFiles.reduce((n, f) => n + f.diagnostics.filter((d) => d.severity === "warning").length, 0) +
        snap.qosFiles.reduce((n, f) => n + f.diagnostics.filter((d) => d.severity === "warning").length, 0) +
        snap.fomFiles.reduce((n, f) => n + f.diagnostics.filter((d) => d.severity === "warning").length, 0);

      void vscode.window.showInformationMessage(
        `Sim Domain validation complete: ${totalErrors} error(s), ${totalWarnings} warning(s) across ${snap.idlFiles.length} IDL, ${snap.qosFiles.length} QoS, and ${snap.fomFiles.length} FOM file(s).`,
      );
      if (totalErrors > 0 || totalWarnings > 0) {
        void vscode.commands.executeCommand("workbench.actions.view.problems");
      }
    }),
    vscode.commands.registerCommand(
      "simDomain.revealLocation",
      async (filePath: string, line: number, column?: number) => {
        if (typeof filePath === "string" && typeof line === "number") {
          await revealLocation(filePath, line, column);
        }
      },
    ),
  );

  // Document Symbol Provider (Outline / Breadcrumbs for .idl)
  context.subscriptions.push(
    vscode.languages.registerDocumentSymbolProvider("idl", {
      provideDocumentSymbols(document: vscode.TextDocument): vscode.DocumentSymbol[] {
        const parsed = parseIdl(document.getText(), document.uri.fsPath, {
          warnUnbounded: false,
        });
        return parsed.symbols.map((sym) => {
          const range = new vscode.Range(sym.line, sym.column, sym.line, sym.column + sym.name.length);
          const kind =
            sym.kind === "module"
              ? vscode.SymbolKind.Module
              : sym.kind === "struct"
                ? vscode.SymbolKind.Struct
                : sym.kind === "enum"
                  ? vscode.SymbolKind.Enum
                  : sym.kind === "const"
                    ? vscode.SymbolKind.Constant
                    : vscode.SymbolKind.TypeParameter;
          const docSym = new vscode.DocumentSymbol(sym.name, sym.qualifiedName, kind, range, range);
          docSym.children = sym.fields.map((f) => {
            const fRange = new vscode.Range(f.line, f.column, f.line, f.column + f.name.length);
            return new vscode.DocumentSymbol(
              f.name,
              `${f.isKey ? "@key " : ""}${f.type}`,
              vscode.SymbolKind.Field,
              fRange,
              fRange,
            );
          });
          return docSym;
        });
      },
    }),
  );

  // Hover Provider for IDL types and HLA FOM dataTypes
  context.subscriptions.push(
    vscode.languages.registerHoverProvider(["idl", "xml"], {
      provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
        const wordRange = document.getWordRangeAtPosition(position, /[A-Za-z_][\w:]*/);
        if (!wordRange) return undefined;
        const word = document.getText(wordRange);

        if (document.languageId === "idl") {
          let found: IdlSymbol | undefined;
          for (const file of idlByPath.values()) {
            found = file.symbols.find((s) => s.name === word || s.qualifiedName === word);
            if (found) break;
          }
          if (!found) return undefined;
          const md = new vscode.MarkdownString();
          md.appendCodeblock(`${found.kind} ${found.qualifiedName}`, "idl");
          if (found.fields.length > 0) {
            for (const f of found.fields.slice(0, 12)) {
              md.appendText(`\n- ${f.isKey ? "@key " : ""}${f.type} ${f.name}`);
            }
          } else if (found.enumerators.length > 0) {
            md.appendText(`\nEnumerators: ${found.enumerators.join(", ")}`);
          } else if (found.targetType) {
            md.appendText(`\nAlias for: ${found.targetType}`);
          }
          return new vscode.Hover(md, wordRange);
        }

        if (document.languageId === "xml") {
          let dt: FomDataType | undefined;
          for (const file of fomByPath.values()) {
            dt = file.dataTypes.find((d) => d.name === word);
            if (dt) break;
          }
          if (!dt) return undefined;
          const md = new vscode.MarkdownString();
          md.appendText(`HLA DataType: ${dt.name} (${dt.category})`);
          if (dt.representation) md.appendText(`\nRepresentation: ${dt.representation}`);
          if (dt.units) md.appendText(`\nUnits: ${dt.units}`);
          if (dt.cardinality) md.appendText(`\nCardinality: ${dt.cardinality}`);
          if (dt.semantics) md.appendText(`\n\n${dt.semantics}`);
          if (dt.fields.length > 0) {
            md.appendText("\n\nFields / Enumerators:");
            for (const f of dt.fields.slice(0, 10)) {
              md.appendText(`\n- ${f.name}${f.dataType ? `: ${f.dataType}` : f.value ? ` = ${f.value}` : ""}`);
            }
          }
          return new vscode.Hover(md, wordRange);
        }

        return undefined;
      },
    }),
  );

  // Live validation on document open / edit (debounced) / save + file watcher for create/delete
  let editTimer: ReturnType<typeof setTimeout> | undefined;
  const handleDoc = (doc: vscode.TextDocument): void => {
    if (!vscode.workspace.getConfiguration("simDomain").get<boolean>("validateOnSave", true)) return;
    if (doc.uri.scheme !== "file") return;
    if (!doc.uri.fsPath.endsWith(".idl") && !doc.uri.fsPath.endsWith(".xml")) return;
    parseDocument(doc.uri, doc.getText());
    syncViewsAndContext();
  };

  const watcher = vscode.workspace.createFileSystemWatcher("**/*.{idl,xml}");
  watcher.onDidDelete((uri) => {
    const filePath = uri.fsPath;
    if (idlByPath.delete(filePath) || qosByPath.delete(filePath) || fomByPath.delete(filePath)) {
      diagnostics.delete(uri);
      syncViewsAndContext();
    }
  });
  watcher.onDidCreate(() => {
    void scanWorkspace();
  });

  context.subscriptions.push(
    watcher,
    {
      dispose: () => {
        if (editTimer) clearTimeout(editTimer);
      },
    },
    vscode.workspace.onDidOpenTextDocument(handleDoc),
    vscode.workspace.onDidSaveTextDocument(handleDoc),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.contentChanges.length === 0) return;
      if (e.document.uri.scheme !== "file") return;
      if (!e.document.uri.fsPath.endsWith(".idl") && !e.document.uri.fsPath.endsWith(".xml")) return;
      if (editTimer) clearTimeout(editTimer);
      editTimer = setTimeout(() => handleDoc(e.document), 200);
    }),
  );

  // Initial background workspace scan
  void scanWorkspace();
}

export function deactivate(): void {
  // Handled by subscriptions
}
