import * as path from "node:path";
import * as vscode from "vscode";
import type {
  DdsQosProfile,
  FomDataType,
  FomInteractionClass,
  FomObjectClass,
  IdlSymbol,
  ParsedFomFile,
  ParsedIdlFile,
  ParsedQosFile,
} from "../shared/types.js";

// ---------------------------------------------------------------------------
// DDS Tree View (IDL files + QoS XML profiles)
// ---------------------------------------------------------------------------

type DdsTreeNode =
  | { kind: "section"; label: string; children: DdsTreeNode[] }
  | { kind: "idlFile"; file: ParsedIdlFile }
  | { kind: "idlSymbol"; symbol: IdlSymbol }
  | { kind: "qosFile"; file: ParsedQosFile }
  | { kind: "qosProfile"; profile: DdsQosProfile };

export class DdsTreeProvider implements vscode.TreeDataProvider<DdsTreeNode> {
  private readonly emitter = new vscode.EventEmitter<DdsTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  private idlFiles: readonly ParsedIdlFile[] = [];
  private qosFiles: readonly ParsedQosFile[] = [];

  update(idlFiles: readonly ParsedIdlFile[], qosFiles: readonly ParsedQosFile[]): void {
    this.idlFiles = idlFiles;
    this.qosFiles = qosFiles;
    this.emitter.fire();
  }

  getTreeItem(node: DdsTreeNode): vscode.TreeItem {
    switch (node.kind) {
      case "section": {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon("folder-library");
        return item;
      }
      case "idlFile": {
        const name = path.basename(node.file.filePath);
        const errs = node.file.diagnostics.filter((d) => d.severity === "error").length;
        const warns = node.file.diagnostics.filter((d) => d.severity === "warning").length;
        const symbolCount = node.file.symbols.filter((s) => s.kind !== "module").length;
        const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.Expanded);
        item.description =
          errs > 0
            ? `${errs} err${warns > 0 ? `, ${warns} warn` : ""}`
            : warns > 0
              ? `${warns} warn`
              : `${symbolCount} symbols`;
        item.tooltip = node.file.filePath;
        item.iconPath = new vscode.ThemeIcon(
          errs > 0 ? "error" : warns > 0 ? "warning" : "file-code",
        );
        return item;
      }
      case "idlSymbol": {
        const s = node.symbol;
        const item = new vscode.TreeItem(s.qualifiedName, vscode.TreeItemCollapsibleState.None);
        const keyCount = s.fields.filter((f) => f.isKey).length;
        item.description =
          s.kind === "struct"
            ? `${s.isTopic ? "@topic " : ""}${s.fields.length} fields${keyCount > 0 ? ` (${keyCount} @key)` : ""}`
            : s.kind === "enum"
              ? `enum (${s.enumerators.length})`
              : s.kind;
        item.iconPath = new vscode.ThemeIcon(
          s.kind === "struct"
            ? s.isTopic
              ? "broadcast"
              : "symbol-struct"
            : s.kind === "enum"
              ? "symbol-enum"
              : "symbol-type-parameter",
        );
        item.command = {
          command: "simDomain.revealLocation",
          title: "Go to IDL symbol",
          arguments: [s.filePath, s.line, s.column],
        };
        return item;
      }
      case "qosFile": {
        const name = path.basename(node.file.filePath);
        const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.Expanded);
        const parts: string[] = [];
        if (node.file.profiles.length > 0) parts.push(`${node.file.profiles.length} profile(s)`);
        if (node.file.symbols.length > 0) parts.push(`${node.file.symbols.length} type(s)`);
        if (node.file.topics.length > 0) parts.push(`${node.file.topics.length} topic(s)`);
        item.description = parts.join(" · ") || "DDS XML";
        item.tooltip = node.file.filePath;
        item.iconPath = new vscode.ThemeIcon(
          node.file.profiles.length > 0 ? "settings-gear" : "file-code",
        );
        return item;
      }
      case "qosProfile": {
        const p = node.profile;
        const item = new vscode.TreeItem(p.id, vscode.TreeItemCollapsibleState.None);
        const parts: string[] = [];
        if (p.dataWriter?.reliability) parts.push(`W:${p.dataWriter.reliability.replace("_RELIABILITY_QOS", "")}`);
        if (p.dataReader?.reliability) parts.push(`R:${p.dataReader.reliability.replace("_RELIABILITY_QOS", "")}`);
        item.description = parts.join(" · ") || p.dialect.toUpperCase();
        item.iconPath = new vscode.ThemeIcon("sliders");
        item.command = {
          command: "simDomain.revealLocation",
          title: "Go to QoS profile",
          arguments: [p.filePath, p.line, 0],
        };
        return item;
      }
    }
  }

  getChildren(node?: DdsTreeNode): DdsTreeNode[] {
    if (!node) {
      const sections: DdsTreeNode[] = [];
      if (this.idlFiles.length > 0) {
        sections.push({
          kind: "section",
          label: `DDS IDL Files (${this.idlFiles.length})`,
          children: this.idlFiles.map((file) => ({ kind: "idlFile", file })),
        });
      }
      if (this.qosFiles.length > 0) {
        sections.push({
          kind: "section",
          label: `DDS XML Files (${this.qosFiles.length})`,
          children: this.qosFiles.map((file) => ({ kind: "qosFile", file })),
        });
      }
      return sections;
    }
    if (node.kind === "section") return node.children;
    if (node.kind === "idlFile") {
      return node.file.symbols
        .filter((s) => s.kind !== "module")
        .map((symbol) => ({ kind: "idlSymbol", symbol }));
    }
    if (node.kind === "qosFile") {
      return [
        ...node.file.profiles.map((profile): DdsTreeNode => ({ kind: "qosProfile", profile })),
        ...node.file.symbols.map((symbol): DdsTreeNode => ({ kind: "idlSymbol", symbol })),
      ];
    }
    return [];
  }
}

// ---------------------------------------------------------------------------
// HLA RPR-FOM Tree View
// ---------------------------------------------------------------------------

type FomTreeNode =
  | { kind: "model"; fom: ParsedFomFile }
  | { kind: "group"; label: string; icon: string; children: FomTreeNode[] }
  | { kind: "objectClass"; cls: FomObjectClass }
  | { kind: "interactionClass"; cls: FomInteractionClass }
  | { kind: "dataType"; dt: FomDataType };

export class FomTreeProvider implements vscode.TreeDataProvider<FomTreeNode> {
  private readonly emitter = new vscode.EventEmitter<FomTreeNode | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  private fomFiles: readonly ParsedFomFile[] = [];
  private mergedObjCounts = new Map<string, number>();
  private mergedInterCounts = new Map<string, number>();

  update(
    fomFiles: readonly ParsedFomFile[],
    mergedObjects: readonly FomObjectClass[] = [],
    mergedInteractions: readonly FomInteractionClass[] = [],
  ): void {
    this.fomFiles = fomFiles;
    this.mergedObjCounts = new Map(
      mergedObjects.map((o) => [o.qualifiedName, o.allAttributes.length]),
    );
    this.mergedInterCounts = new Map(
      mergedInteractions.map((i) => [i.qualifiedName, i.allParameters.length]),
    );
    this.emitter.fire();
  }

  getTreeItem(node: FomTreeNode): vscode.TreeItem {
    switch (node.kind) {
      case "model": {
        const item = new vscode.TreeItem(
          node.fom.modelName,
          vscode.TreeItemCollapsibleState.Expanded,
        );
        item.description = node.fom.modelVersion ?? path.basename(node.fom.filePath);
        item.tooltip = node.fom.filePath;
        item.iconPath = new vscode.ThemeIcon("layers");
        return item;
      }
      case "group": {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Collapsed);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        return item;
      }
      case "objectClass": {
        const hasChildren = node.cls.children.length > 0;
        const item = new vscode.TreeItem(
          node.cls.name,
          hasChildren
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None,
        );
        const totalAttrs =
          this.mergedObjCounts.get(node.cls.qualifiedName) ?? node.cls.allAttributes.length;
        item.description = `${node.cls.ownAttributes.length} own / ${totalAttrs} total`;
        item.tooltip = node.cls.semantics ?? node.cls.qualifiedName;
        item.iconPath = new vscode.ThemeIcon("symbol-class");
        item.command = {
          command: "simDomain.revealLocation",
          title: "Go to Object Class",
          arguments: [node.cls.filePath, node.cls.line, 0],
        };
        return item;
      }
      case "interactionClass": {
        const hasChildren = node.cls.children.length > 0;
        const item = new vscode.TreeItem(
          node.cls.name,
          hasChildren
            ? vscode.TreeItemCollapsibleState.Collapsed
            : vscode.TreeItemCollapsibleState.None,
        );
        const totalParams =
          this.mergedInterCounts.get(node.cls.qualifiedName) ?? node.cls.allParameters.length;
        item.description = `${node.cls.ownParameters.length} own / ${totalParams} total`;
        item.tooltip = node.cls.semantics ?? node.cls.qualifiedName;
        item.iconPath = new vscode.ThemeIcon("symbol-event");
        item.command = {
          command: "simDomain.revealLocation",
          title: "Go to Interaction Class",
          arguments: [node.cls.filePath, node.cls.line, 0],
        };
        return item;
      }
      case "dataType": {
        const item = new vscode.TreeItem(node.dt.name, vscode.TreeItemCollapsibleState.None);
        item.description = node.dt.representation
          ? `${node.dt.category} (${node.dt.representation})`
          : node.dt.category;
        item.tooltip = node.dt.semantics ?? node.dt.name;
        item.iconPath = new vscode.ThemeIcon("symbol-interface");
        item.command = {
          command: "simDomain.revealLocation",
          title: "Go to Data Type",
          arguments: [node.dt.filePath, node.dt.line, 0],
        };
        return item;
      }
    }
  }

  getChildren(node?: FomTreeNode): FomTreeNode[] {
    if (!node) {
      return this.fomFiles.map((fom) => ({ kind: "model", fom }));
    }
    if (node.kind === "model") {
      return [
        {
          kind: "group",
          label: `Object Classes (${node.fom.flatObjectClasses.length})`,
          icon: "symbol-class",
          children: node.fom.objectClasses.map((cls) => ({ kind: "objectClass", cls })),
        },
        {
          kind: "group",
          label: `Interaction Classes (${node.fom.flatInteractionClasses.length})`,
          icon: "symbol-event",
          children: node.fom.interactionClasses.map((cls) => ({ kind: "interactionClass", cls })),
        },
        {
          kind: "group",
          label: `Data Types (${node.fom.dataTypes.length})`,
          icon: "symbol-interface",
          children: node.fom.dataTypes.map((dt) => ({ kind: "dataType", dt })),
        },
      ];
    }
    if (node.kind === "group") return node.children;
    if (node.kind === "objectClass") {
      return node.cls.children.map((cls) => ({ kind: "objectClass", cls }));
    }
    if (node.kind === "interactionClass") {
      return node.cls.children.map((cls) => ({ kind: "interactionClass", cls }));
    }
    return [];
  }
}
