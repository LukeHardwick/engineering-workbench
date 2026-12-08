export type DiagnosticSeverity = "error" | "warning" | "info";

export interface SourceLocation {
  readonly filePath: string;
  readonly line: number; // 0-based
  readonly column: number; // 0-based
  readonly endLine?: number;
  readonly endColumn?: number;
}

export interface DomainDiagnostic {
  readonly code: string;
  readonly severity: DiagnosticSeverity;
  readonly message: string;
  readonly line: number; // 0-based
  readonly column: number; // 0-based
  readonly endColumn?: number;
}

// ---------------------------------------------------------------------------
// DDS IDL Models
// ---------------------------------------------------------------------------

export interface IdlAnnotation {
  readonly name: string;
  readonly value?: string;
}

export interface IdlField {
  readonly name: string;
  readonly type: string;
  readonly line: number;
  readonly column: number;
  readonly isKey: boolean;
  readonly isOptional: boolean;
  readonly memberId?: number;
  readonly annotations: readonly IdlAnnotation[];
}

export type IdlSymbolKind = "module" | "struct" | "enum" | "union" | "typedef" | "const";

export interface IdlSymbol {
  readonly kind: IdlSymbolKind;
  readonly name: string;
  readonly qualifiedName: string;
  readonly filePath: string;
  readonly line: number;
  readonly column: number;
  readonly baseType?: string;
  readonly isTopic?: boolean;
  readonly isNested?: boolean;
  readonly annotations: readonly IdlAnnotation[];
  readonly fields: readonly IdlField[];
  readonly enumerators: readonly string[];
  readonly targetType?: string;
}

export interface ParsedIdlFile {
  readonly filePath: string;
  readonly includes: readonly string[];
  readonly symbols: readonly IdlSymbol[];
  readonly diagnostics: readonly DomainDiagnostic[];
}

// ---------------------------------------------------------------------------
// DDS QoS Models
// ---------------------------------------------------------------------------

export interface QosDuration {
  readonly sec: number | "INFINITE";
  readonly nanosec: number;
}

export interface QosEntityPolicy {
  readonly reliability?: string;
  readonly durability?: string;
  readonly historyKind?: string;
  readonly historyDepth?: number;
  readonly maxSamples?: number;
  readonly maxInstances?: number;
  readonly maxSamplesPerInstance?: number;
  readonly deadlinePeriod?: QosDuration;
  readonly timeBasedFilterMinSep?: QosDuration;
  readonly livelinessKind?: string;
  readonly livelinessLeaseDuration?: QosDuration;
  readonly ownershipKind?: string;
  readonly line: number;
}

export interface DdsQosProfile {
  readonly id: string;
  readonly library?: string;
  readonly name: string;
  readonly dialect: "rti" | "fastdds" | "generic";
  readonly filePath: string;
  readonly line: number;
  readonly isDefault?: boolean;
  readonly dataWriter?: QosEntityPolicy;
  readonly dataReader?: QosEntityPolicy;
}

export interface RxoMismatch {
  readonly policy: string;
  readonly offered: string;
  readonly requested: string;
  readonly reason: string;
}

export interface RxoCompatibilityResult {
  readonly compatible: boolean;
  readonly writerProfileId: string;
  readonly readerProfileId: string;
  readonly mismatches: readonly RxoMismatch[];
  readonly warnings: readonly string[];
}

export interface DdsXmlTopic {
  readonly name: string;
  readonly typeRef: string;
  readonly domainName?: string;
  readonly domainId?: number;
  readonly filePath: string;
  readonly line: number;
}

export interface ParsedQosFile {
  readonly filePath: string;
  readonly isDdsQos: boolean;
  readonly profiles: readonly DdsQosProfile[];
  readonly symbols: readonly IdlSymbol[];
  readonly topics: readonly DdsXmlTopic[];
  readonly diagnostics: readonly DomainDiagnostic[];
}

// ---------------------------------------------------------------------------
// HLA IEEE 1516-2010 / RPR-FOM Models
// ---------------------------------------------------------------------------

export interface FomAttribute {
  readonly name: string;
  readonly dataType: string;
  readonly updateType?: string;
  readonly ownership?: string;
  readonly sharing?: string;
  readonly transportation?: string;
  readonly order?: string;
  readonly semantics?: string;
  readonly declaredIn: string;
  readonly line: number;
}

export interface FomObjectClass {
  readonly name: string;
  readonly qualifiedName: string;
  readonly parentName?: string;
  readonly sharing?: string;
  readonly semantics?: string;
  readonly filePath: string;
  readonly line: number;
  readonly ownAttributes: readonly FomAttribute[];
  readonly allAttributes: readonly FomAttribute[];
  readonly children: readonly FomObjectClass[];
}

export interface FomParameter {
  readonly name: string;
  readonly dataType: string;
  readonly semantics?: string;
  readonly declaredIn: string;
  readonly line: number;
}

export interface FomInteractionClass {
  readonly name: string;
  readonly qualifiedName: string;
  readonly parentName?: string;
  readonly sharing?: string;
  readonly transportation?: string;
  readonly order?: string;
  readonly semantics?: string;
  readonly filePath: string;
  readonly line: number;
  readonly ownParameters: readonly FomParameter[];
  readonly allParameters: readonly FomParameter[];
  readonly children: readonly FomInteractionClass[];
}

export type FomDataTypeCategory =
  | "basic"
  | "simple"
  | "enumerated"
  | "array"
  | "fixedRecord"
  | "variantRecord";

export interface FomDataTypeField {
  readonly name: string;
  readonly dataType?: string;
  readonly value?: string;
  readonly semantics?: string;
}

export interface FomDataType {
  readonly name: string;
  readonly category: FomDataTypeCategory;
  readonly representation?: string;
  readonly units?: string;
  readonly encoding?: string;
  readonly cardinality?: string;
  readonly semantics?: string;
  readonly fields: readonly FomDataTypeField[];
  readonly filePath: string;
  readonly line: number;
}

export interface ParsedFomFile {
  readonly filePath: string;
  readonly isHlaFom: boolean;
  readonly modelName: string;
  readonly modelVersion?: string;
  readonly objectClasses: readonly FomObjectClass[];
  readonly flatObjectClasses: readonly FomObjectClass[];
  readonly interactionClasses: readonly FomInteractionClass[];
  readonly flatInteractionClasses: readonly FomInteractionClass[];
  readonly dataTypes: readonly FomDataType[];
  readonly diagnostics: readonly DomainDiagnostic[];
}

// ---------------------------------------------------------------------------
// Webview Protocol
// ---------------------------------------------------------------------------

export interface WorkspaceSimSnapshot {
  readonly idlFiles: readonly ParsedIdlFile[];
  readonly qosFiles: readonly ParsedQosFile[];
  readonly fomFiles: readonly ParsedFomFile[];
  readonly mergedObjects: readonly FomObjectClass[];
  readonly mergedInteractions: readonly FomInteractionClass[];
  readonly mergedDataTypes: readonly FomDataType[];
  readonly initialTab?: "fom" | "dds";
  readonly selectedKey?: string;
}

export type HostToWebviewMessage =
  | { readonly type: "snapshot"; readonly data: WorkspaceSimSnapshot }
  | { readonly type: "rxoResult"; readonly result: RxoCompatibilityResult };

export type WebviewToHostMessage =
  | { readonly type: "ready" }
  | { readonly type: "refresh" }
  | { readonly type: "reveal"; readonly filePath: string; readonly line: number; readonly column?: number }
  | { readonly type: "checkRxo"; readonly writerProfileId: string; readonly readerProfileId: string };
