import type {
  DomainDiagnostic,
  IdlAnnotation,
  IdlField,
  IdlSymbol,
  ParsedIdlFile,
} from "../shared/types.js";

const IDL_PRIMITIVES = new Set([
  "boolean",
  "octet",
  "char",
  "wchar",
  "short",
  "long",
  "float",
  "double",
  "string",
  "wstring",
  "any",
  "void",
  "int8",
  "uint8",
  "int16",
  "uint16",
  "int32",
  "uint32",
  "int64",
  "uint64",
  "unsigned",
]);

export interface IdlParseOptions {
  readonly warnUnbounded?: boolean;
  readonly knownExternalTypes?: ReadonlySet<string>;
}

interface PendingContainer {
  readonly kind: "module" | "struct" | "enum" | "union";
  readonly name: string;
  readonly qualifiedName: string;
  readonly line: number;
  readonly column: number;
  readonly baseType?: string;
  readonly annotations: IdlAnnotation[];
  readonly fields: IdlField[];
  readonly enumerators: string[];
  readonly seenFieldNames: Set<string>;
  readonly seenMemberIds: Map<number, string>;
}

function extractReferencedTypes(rawType: string): { baseNames: string[]; hasUnbounded: boolean } {
  const cleaned = rawType.replace(/\[[^\]]*\]/g, "").trim();
  const baseNames: string[] = [];
  let hasUnbounded = false;

  // Check unbounded string / wstring (no <N> bound)
  if (/^\b(w?string)\b(?!\s*<)/.test(cleaned)) {
    hasUnbounded = true;
    return { baseNames, hasUnbounded };
  }
  if (/^\b(w?string)\s*<[^>]+>$/.test(cleaned)) {
    return { baseNames, hasUnbounded };
  }

  // sequence<T> or sequence<T, N>
  const seqMatch = /^sequence\s*<(.+)>$/.exec(cleaned);
  if (seqMatch?.[1]) {
    const inner = seqMatch[1];
    // Split top-level comma
    let depth = 0;
    let commaIdx = -1;
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "<") depth++;
      else if (ch === ">") depth--;
      else if (ch === "," && depth === 0) {
        commaIdx = i;
        break;
      }
    }
    const elemType = (commaIdx >= 0 ? inner.slice(0, commaIdx) : inner).trim();
    if (commaIdx < 0) hasUnbounded = true;
    const sub = extractReferencedTypes(elemType);
    baseNames.push(...sub.baseNames);
    if (sub.hasUnbounded) hasUnbounded = true;
    return { baseNames, hasUnbounded };
  }

  // map<K, V> or map<K, V, N>
  const mapMatch = /^map\s*<(.+)>$/.exec(cleaned);
  if (mapMatch?.[1]) {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    const inner = mapMatch[1];
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === "<") depth++;
      else if (ch === ">") depth--;
      else if (ch === "," && depth === 0) {
        parts.push(inner.slice(start, i).trim());
        start = i + 1;
      }
    }
    parts.push(inner.slice(start).trim());
    if (parts.length < 3) hasUnbounded = true;
    for (const part of parts.slice(0, 2)) {
      const sub = extractReferencedTypes(part);
      baseNames.push(...sub.baseNames);
      if (sub.hasUnbounded) hasUnbounded = true;
    }
    return { baseNames, hasUnbounded };
  }

  // Multi-word primitives: unsigned short, unsigned long long, long double, etc.
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.every((w) => IDL_PRIMITIVES.has(w))) {
    return { baseNames, hasUnbounded };
  }

  if (cleaned) {
    baseNames.push(cleaned.replace(/^::/, ""));
  }
  return { baseNames, hasUnbounded };
}

function parseAnnotationsFromText(text: string): {
  annotations: IdlAnnotation[];
  remainder: string;
} {
  const annotations: IdlAnnotation[] = [];
  let remainder = text;
  const annRe = /@([A-Za-z_][A-Za-z0-9_:]*)(?:\s*\(([^)]*)\))?/g;
  remainder = remainder.replace(annRe, (_m, name: string, value?: string) => {
    annotations.push({ name, value: value?.trim() });
    return "";
  });
  return { annotations, remainder: remainder.trim() };
}

/**
 * Parses and validates an OMG IDL 4.2 / DDS IDL source file.
 */
export function parseIdl(
  source: string,
  filePath: string,
  options: IdlParseOptions = {},
): ParsedIdlFile {
  const warnUnbounded = options.warnUnbounded ?? true;
  const includes: string[] = [];
  const symbols: IdlSymbol[] = [];
  const diagnostics: DomainDiagnostic[] = [];
  const containerStack: PendingContainer[] = [];
  const seenQualifiedNames = new Map<string, number>();
  const keylistPragmas = new Map<string, Set<string>>();

  let pendingAnnotations: IdlAnnotation[] = [];
  let inBlockComment = false;

  const lines = source.split(/\r?\n/);

  const currentModulePrefix = (): string =>
    containerStack
      .filter((c) => c.kind === "module")
      .map((c) => c.name)
      .join("::");

  const qualify = (name: string): string => {
    const prefix = currentModulePrefix();
    return prefix ? `${prefix}::${name}` : name;
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    let raw = lines[lineIdx] ?? "";

    // Detect legacy RTI/OpenDDS //@key inline comments before stripping comments
    const hasLegacyKey = /\/\/\s*@key\b/.test(raw);
    const pragmaKeylistMatch = /^\s*#\s*pragma\s+keylist\s+([A-Za-z_][\w:]*)\s+(.+)$/.exec(raw);
    if (pragmaKeylistMatch?.[1] && pragmaKeylistMatch[2]) {
      const target = pragmaKeylistMatch[1].trim();
      const keys = pragmaKeylistMatch[2].trim().split(/\s+/).filter(Boolean);
      const set = keylistPragmas.get(target) ?? new Set<string>();
      for (const k of keys) set.add(k);
      keylistPragmas.set(target, set);
      continue;
    }

    // Handle block comments across lines
    if (inBlockComment) {
      const endIdx = raw.indexOf("*/");
      if (endIdx < 0) continue;
      raw = raw.slice(endIdx + 2);
      inBlockComment = false;
    }
    while (true) {
      const startIdx = raw.indexOf("/*");
      if (startIdx < 0) break;
      const endIdx = raw.indexOf("*/", startIdx + 2);
      if (endIdx < 0) {
        raw = raw.slice(0, startIdx);
        inBlockComment = true;
        break;
      }
      raw = raw.slice(0, startIdx) + raw.slice(endIdx + 2);
    }

    // Strip line comments
    const lineCommentIdx = raw.indexOf("//");
    if (lineCommentIdx >= 0) {
      raw = raw.slice(0, lineCommentIdx);
    }

    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Preprocessor directives
    if (trimmed.startsWith("#")) {
      const incMatch = /^#\s*include\s+[<"]([^>"]+)[>"]/.exec(trimmed);
      if (incMatch?.[1]) {
        includes.push(incMatch[1]);
      }
      continue;
    }

    // Collect annotations on this line
    const { annotations: lineAnnotations, remainder } = parseAnnotationsFromText(trimmed);
    if (lineAnnotations.length > 0) {
      pendingAnnotations.push(...lineAnnotations);
    }
    if (!remainder) continue;

    // Closing brace '};' or '}'
    if (remainder.startsWith("}")) {
      const container = containerStack.pop();
      if (!container) {
        diagnostics.push({
          code: "idl.unexpectedBrace",
          severity: "error",
          message: "Unexpected closing brace '}'.",
          line: lineIdx,
          column: raw.indexOf("}"),
        });
        continue;
      }
      if (container.kind !== "module" && !remainder.includes(";")) {
        diagnostics.push({
          code: "idl.missingSemicolon",
          severity: "error",
          message: `Missing trailing semicolon ';' after ${container.kind} '${container.name}'.`,
          line: lineIdx,
          column: raw.indexOf("}"),
        });
      }
      const isTopic = container.annotations.some((a) => a.name === "topic");
      const isNested = container.annotations.some((a) => a.name === "nested");

      const sym: IdlSymbol = {
        kind: container.kind,
        name: container.name,
        qualifiedName: container.qualifiedName,
        filePath,
        line: container.line,
        column: container.column,
        baseType: container.baseType,
        isTopic,
        isNested,
        annotations: container.annotations,
        fields: container.fields,
        enumerators: container.enumerators,
      };
      symbols.push(sym);
      pendingAnnotations = [];
      continue;
    }

    // Module declaration
    const modMatch = /^module\s+([A-Za-z_]\w*)\s*(\{?)$/.exec(remainder);
    if (modMatch?.[1]) {
      const name = modMatch[1];
      containerStack.push({
        kind: "module",
        name,
        qualifiedName: qualify(name),
        line: lineIdx,
        column: Math.max(0, raw.indexOf(name)),
        annotations: pendingAnnotations,
        fields: [],
        enumerators: [],
        seenFieldNames: new Set(),
        seenMemberIds: new Map(),
      });
      pendingAnnotations = [];
      continue;
    }

    // Struct declaration (supports inheritance `struct Child : Parent`)
    const structMatch =
      /^struct\s+([A-Za-z_]\w*)(?:\s*:\s*([A-Za-z_][\w:]*))?\s*(\{?)$/.exec(remainder);
    if (structMatch?.[1]) {
      const name = structMatch[1];
      const qName = qualify(name);
      if (seenQualifiedNames.has(qName)) {
        diagnostics.push({
          code: "idl.duplicateSymbol",
          severity: "error",
          message: `Duplicate IDL symbol '${qName}' (first declared on line ${(seenQualifiedNames.get(qName) ?? 0) + 1}).`,
          line: lineIdx,
          column: Math.max(0, raw.indexOf(name)),
        });
      } else {
        seenQualifiedNames.set(qName, lineIdx);
      }
      containerStack.push({
        kind: "struct",
        name,
        qualifiedName: qName,
        line: lineIdx,
        column: Math.max(0, raw.indexOf(name)),
        baseType: structMatch[2],
        annotations: pendingAnnotations,
        fields: [],
        enumerators: [],
        seenFieldNames: new Set(),
        seenMemberIds: new Map(),
      });
      pendingAnnotations = [];
      continue;
    }

    // Enum declaration
    const enumMatch = /^enum\s+([A-Za-z_]\w*)\s*(\{?)$/.exec(remainder);
    if (enumMatch?.[1]) {
      const name = enumMatch[1];
      const qName = qualify(name);
      if (seenQualifiedNames.has(qName)) {
        diagnostics.push({
          code: "idl.duplicateSymbol",
          severity: "error",
          message: `Duplicate IDL symbol '${qName}'.`,
          line: lineIdx,
          column: Math.max(0, raw.indexOf(name)),
        });
      } else {
        seenQualifiedNames.set(qName, lineIdx);
      }
      containerStack.push({
        kind: "enum",
        name,
        qualifiedName: qName,
        line: lineIdx,
        column: Math.max(0, raw.indexOf(name)),
        annotations: pendingAnnotations,
        fields: [],
        enumerators: [],
        seenFieldNames: new Set(),
        seenMemberIds: new Map(),
      });
      pendingAnnotations = [];
      continue;
    }

    // Union declaration
    const unionMatch = /^union\s+([A-Za-z_]\w*)\s+switch\s*\(([^)]+)\)\s*(\{?)$/.exec(remainder);
    if (unionMatch?.[1]) {
      const name = unionMatch[1];
      const qName = qualify(name);
      seenQualifiedNames.set(qName, lineIdx);
      containerStack.push({
        kind: "union",
        name,
        qualifiedName: qName,
        line: lineIdx,
        column: Math.max(0, raw.indexOf(name)),
        baseType: unionMatch[2]?.trim(),
        annotations: pendingAnnotations,
        fields: [],
        enumerators: [],
        seenFieldNames: new Set(),
        seenMemberIds: new Map(),
      });
      pendingAnnotations = [];
      continue;
    }

    // Standalone opening brace on its own line
    if (remainder === "{") {
      continue;
    }

    // Typedef declaration
    const typedefMatch = /^typedef\s+(.+?)\s+([A-Za-z_]\w*(?:\s*\[[^\]]*\])?)\s*;$/.exec(remainder);
    if (typedefMatch?.[1] && typedefMatch[2]) {
      const targetType = typedefMatch[1].trim();
      const name = typedefMatch[2].replace(/\[.*$/, "").trim();
      const qName = qualify(name);
      seenQualifiedNames.set(qName, lineIdx);
      symbols.push({
        kind: "typedef",
        name,
        qualifiedName: qName,
        filePath,
        line: lineIdx,
        column: Math.max(0, raw.indexOf(name)),
        targetType,
        annotations: pendingAnnotations,
        fields: [],
        enumerators: [],
      });
      pendingAnnotations = [];
      continue;
    }

    // Const declaration
    const constMatch = /^const\s+(.+?)\s+([A-Za-z_]\w*)\s*=\s*(.+?)\s*;$/.exec(remainder);
    if (constMatch?.[1] && constMatch[2]) {
      const name = constMatch[2];
      const qName = qualify(name);
      symbols.push({
        kind: "const",
        name,
        qualifiedName: qName,
        filePath,
        line: lineIdx,
        column: Math.max(0, raw.indexOf(name)),
        targetType: constMatch[1].trim(),
        annotations: pendingAnnotations,
        fields: [],
        enumerators: [],
      });
      pendingAnnotations = [];
      continue;
    }

    // Inside enum body
    const top = containerStack[containerStack.length - 1];
    if (top?.kind === "enum") {
      const parts = remainder.split(",").map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        const enumName = part.split(/\s*=\s*/)[0]?.trim();
        if (enumName && /^[A-Za-z_]\w*$/.test(enumName)) {
          if (top.seenFieldNames.has(enumName)) {
            diagnostics.push({
              code: "idl.duplicateEnumerator",
              severity: "error",
              message: `Duplicate enumerator '${enumName}' in enum '${top.name}'.`,
              line: lineIdx,
              column: Math.max(0, raw.indexOf(enumName)),
            });
          } else {
            top.seenFieldNames.add(enumName);
            top.enumerators.push(enumName);
          }
        }
      }
      pendingAnnotations = [];
      continue;
    }

    // Inside struct or union body: parse field declaration
    if (top && (top.kind === "struct" || top.kind === "union")) {
      const cleanStmt =
        top.kind === "union"
          ? remainder.replace(/^(?:case\s+[^:]+:|default\s*:)\s*/, "")
          : remainder;
      if (!cleanStmt) continue;

      if (!cleanStmt.endsWith(";")) {
        diagnostics.push({
          code: "idl.missingSemicolon",
          severity: "error",
          message: `Expected ';' at end of member declaration in ${top.kind} '${top.name}'.`,
          line: lineIdx,
          column: raw.length,
        });
        pendingAnnotations = [];
        continue;
      }

      const stmtBody = cleanStmt.slice(0, -1).trim();
      const fieldMatch = /^(.+?)\s+([A-Za-z_]\w*)(\s*\[[^\]]*\])?$/.exec(stmtBody);
      if (fieldMatch?.[1] && fieldMatch[2]) {
        const fieldType = `${fieldMatch[1].trim()}${fieldMatch[3]?.trim() ?? ""}`;
        const fieldName = fieldMatch[2];
        const fieldCol = Math.max(0, raw.indexOf(fieldName));
        const isKey =
          hasLegacyKey || pendingAnnotations.some((a) => a.name === "key" || a.name === "Key");
        const isOptional = pendingAnnotations.some((a) => a.name === "optional");
        const idAnn = pendingAnnotations.find((a) => a.name === "id");
        const memberId = idAnn?.value !== undefined ? Number.parseInt(idAnn.value, 10) : undefined;

        if (top.seenFieldNames.has(fieldName)) {
          diagnostics.push({
            code: "idl.duplicateField",
            severity: "error",
            message: `Duplicate member '${fieldName}' in ${top.kind} '${top.name}'.`,
            line: lineIdx,
            column: fieldCol,
          });
        } else {
          top.seenFieldNames.add(fieldName);
        }

        if (isKey && isOptional) {
          diagnostics.push({
            code: "idl.keyCannotBeOptional",
            severity: "error",
            message: `Member '${fieldName}' cannot have both @key and @optional (forbidden by OMG DDS-XTypes).`,
            line: lineIdx,
            column: fieldCol,
          });
        }

        if (memberId !== undefined && !Number.isNaN(memberId)) {
          const existing = top.seenMemberIds.get(memberId);
          if (existing) {
            diagnostics.push({
              code: "idl.duplicateMemberId",
              severity: "error",
              message: `Duplicate @id(${memberId}) on '${fieldName}' (already used by '${existing}').`,
              line: lineIdx,
              column: fieldCol,
            });
          } else {
            top.seenMemberIds.set(memberId, fieldName);
          }
        }

        top.fields.push({
          name: fieldName,
          type: fieldType,
          line: lineIdx,
          column: fieldCol,
          isKey,
          isOptional,
          memberId: memberId !== undefined && !Number.isNaN(memberId) ? memberId : undefined,
          annotations: pendingAnnotations,
        });
      }
      pendingAnnotations = [];
    }
  }

  // Flag unclosed containers
  for (const unclosed of containerStack) {
    diagnostics.push({
      code: "idl.unclosedContainer",
      severity: "error",
      message: `Unclosed ${unclosed.kind} '${unclosed.name}' (missing '}').`,
      line: unclosed.line,
      column: unclosed.column,
    });
  }

  // Apply #pragma keylist markings
  const finalSymbols: IdlSymbol[] = [];
  for (const sym of symbols) {
    const pragmaKeys = keylistPragmas.get(sym.name) ?? keylistPragmas.get(sym.qualifiedName);
    if (!pragmaKeys || sym.kind !== "struct") {
      finalSymbols.push(sym);
      continue;
    }
    const updatedFields: IdlField[] = [];
    for (const f of sym.fields) {
      updatedFields.push(pragmaKeys.has(f.name) ? { ...f, isKey: true } : f);
    }
    finalSymbols.push({
      ...sym,
      isTopic: true,
      fields: updatedFields,
    });
  }

  // Build known local + external type set for second-pass type & unbounded checks
  const knownTypes = new Set<string>(options.knownExternalTypes ?? []);
  for (const sym of finalSymbols) {
    if (sym.kind !== "module" && sym.kind !== "const") {
      knownTypes.add(sym.name);
      knownTypes.add(sym.qualifiedName);
    }
  }

  const hasIncludes = includes.length > 0;
  for (const sym of finalSymbols) {
    if (sym.kind !== "struct" && sym.kind !== "union") continue;

    for (const field of sym.fields) {
      const { baseNames, hasUnbounded } = extractReferencedTypes(field.type);

      if (warnUnbounded && hasUnbounded) {
        diagnostics.push({
          code: "idl.unboundedType",
          severity: "warning",
          message: `Unbounded type '${field.type}' on '${sym.name}.${field.name}' can cause dynamic heap allocations in real-time DDS middleware. Consider adding an explicit bound (e.g. string<64> or sequence<T, 128>).`,
          line: field.line,
          column: field.column,
        });
      }

      for (const ref of baseNames) {
        const simple = ref.includes("::") ? ref.slice(ref.lastIndexOf("::") + 2) : ref;
        if (!knownTypes.has(ref) && !knownTypes.has(simple)) {
          diagnostics.push({
            code: "idl.unknownType",
            severity: hasIncludes ? "info" : "warning",
            message: hasIncludes
              ? `Type '${ref}' is not declared in this file (may be imported via #include).`
              : `Unknown type '${ref}' referenced by '${sym.name}.${field.name}'.`,
            line: field.line,
            column: field.column,
          });
        }
      }
    }

    if (sym.kind === "struct" && sym.isTopic && !sym.fields.some((f) => f.isKey)) {
      diagnostics.push({
        code: "idl.topicWithoutKey",
        severity: "info",
        message: `@topic struct '${sym.name}' has no @key member (single-instance topic). Add @key if instances are keyed by entity ID.`,
        line: sym.line,
        column: sym.column,
      });
    }
  }

  return {
    filePath,
    includes,
    symbols: finalSymbols,
    diagnostics,
  };
}
