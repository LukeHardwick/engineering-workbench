import type {
  DdsQosProfile,
  DdsXmlTopic,
  DomainDiagnostic,
  IdlField,
  IdlSymbol,
  ParsedQosFile,
  QosDuration,
  QosEntityPolicy,
  RxoCompatibilityResult,
  RxoMismatch,
} from "../shared/types.js";
import { childText, findChild, findChildren, parseXmlLite, type XmlNode } from "./xmlLite.js";

const VALID_RELIABILITY = new Set([
  "BEST_EFFORT",
  "BEST_EFFORT_RELIABILITY_QOS",
  "RELIABLE",
  "RELIABLE_RELIABILITY_QOS",
]);

const VALID_DURABILITY = new Set([
  "VOLATILE",
  "VOLATILE_DURABILITY_QOS",
  "TRANSIENT_LOCAL",
  "TRANSIENT_LOCAL_DURABILITY_QOS",
  "TRANSIENT",
  "TRANSIENT_DURABILITY_QOS",
  "PERSISTENT",
  "PERSISTENT_DURABILITY_QOS",
]);

const VALID_HISTORY = new Set([
  "KEEP_LAST",
  "KEEP_LAST_HISTORY_QOS",
  "KEEP_ALL",
  "KEEP_ALL_HISTORY_QOS",
]);

const VALID_LIVELINESS = new Set([
  "AUTOMATIC",
  "AUTOMATIC_LIVELINESS_QOS",
  "MANUAL_BY_PARTICIPANT",
  "MANUAL_BY_PARTICIPANT_LIVELINESS_QOS",
  "MANUAL_BY_TOPIC",
  "MANUAL_BY_TOPIC_LIVELINESS_QOS",
]);

const VALID_OWNERSHIP = new Set([
  "SHARED",
  "SHARED_OWNERSHIP_QOS",
  "EXCLUSIVE",
  "EXCLUSIVE_OWNERSHIP_QOS",
]);

function normalizeReliability(raw?: string): "BEST_EFFORT" | "RELIABLE" | undefined {
  if (!raw) return undefined;
  const upper = raw.toUpperCase();
  if (upper.startsWith("RELIABLE")) return "RELIABLE";
  if (upper.startsWith("BEST_EFFORT")) return "BEST_EFFORT";
  return undefined;
}

const DURABILITY_RANK: Readonly<Record<string, number>> = {
  VOLATILE: 0,
  TRANSIENT_LOCAL: 1,
  TRANSIENT: 2,
  PERSISTENT: 3,
};

function normalizeDurability(raw?: string): string | undefined {
  if (!raw) return undefined;
  const upper = raw.toUpperCase();
  if (upper.startsWith("TRANSIENT_LOCAL")) return "TRANSIENT_LOCAL";
  if (upper.startsWith("TRANSIENT")) return "TRANSIENT";
  if (upper.startsWith("PERSISTENT")) return "PERSISTENT";
  if (upper.startsWith("VOLATILE")) return "VOLATILE";
  return undefined;
}

const LIVELINESS_RANK: Readonly<Record<string, number>> = {
  AUTOMATIC: 0,
  MANUAL_BY_PARTICIPANT: 1,
  MANUAL_BY_TOPIC: 2,
};

function normalizeLiveliness(raw?: string): string | undefined {
  if (!raw) return undefined;
  const upper = raw.toUpperCase();
  if (upper.startsWith("MANUAL_BY_TOPIC")) return "MANUAL_BY_TOPIC";
  if (upper.startsWith("MANUAL_BY_PARTICIPANT")) return "MANUAL_BY_PARTICIPANT";
  if (upper.startsWith("AUTOMATIC")) return "AUTOMATIC";
  return undefined;
}

function normalizeOwnership(raw?: string): "SHARED" | "EXCLUSIVE" | undefined {
  if (!raw) return undefined;
  const upper = raw.toUpperCase();
  if (upper.startsWith("EXCLUSIVE")) return "EXCLUSIVE";
  if (upper.startsWith("SHARED")) return "SHARED";
  return undefined;
}

function parseIntField(raw?: string): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "LENGTH_UNLIMITED" || trimmed === "DURATION_INFINITE_SEC") {
    return -1;
  }
  const n = Number.parseInt(trimmed, 10);
  return Number.isNaN(n) ? undefined : n;
}

function parseDuration(node?: XmlNode): QosDuration | undefined {
  if (!node) return undefined;
  const secRaw = childText(node, "sec") ?? childText(node, "seconds");
  const nanoRaw = childText(node, "nanosec") ?? childText(node, "nanoseconds");
  if (!secRaw && !nanoRaw) return undefined;
  if (secRaw && /INFINITE/i.test(secRaw)) {
    return { sec: "INFINITE", nanosec: 0 };
  }
  const sec = secRaw ? Number.parseInt(secRaw, 10) : 0;
  const nanosec = nanoRaw ? Number.parseInt(nanoRaw, 10) : 0;
  if (Number.isNaN(sec) || Number.isNaN(nanosec)) return undefined;
  return { sec, nanosec };
}

function durationToNs(d: QosDuration): number {
  if (d.sec === "INFINITE") return Number.POSITIVE_INFINITY;
  return d.sec * 1_000_000_000 + d.nanosec;
}

function formatDuration(d?: QosDuration): string {
  if (!d) return "INFINITE";
  if (d.sec === "INFINITE") return "INFINITE";
  if (d.nanosec === 0) return `${d.sec}s`;
  return `${d.sec}s ${Math.round(d.nanosec / 1_000_000)}ms`;
}

function extractEntityPolicy(
  entityNode: XmlNode,
  diagnostics: DomainDiagnostic[],
  profileLabel: string,
): QosEntityPolicy {
  // Fast DDS wraps QoS policies inside <qos>...</qos>; RTI places them directly inside <datawriter_qos>
  const qosContainer = findChild(entityNode, "qos") ?? entityNode;

  const relNode = findChild(qosContainer, "reliability");
  const reliability = relNode ? childText(relNode, "kind") : undefined;
  if (reliability && !VALID_RELIABILITY.has(reliability.toUpperCase())) {
    diagnostics.push({
      code: "qos.invalidReliability",
      severity: "error",
      message: `Invalid reliability kind '${reliability}' in ${profileLabel}. Expected RELIABLE[_RELIABILITY_QOS] or BEST_EFFORT[_RELIABILITY_QOS].`,
      line: relNode?.line ?? entityNode.line,
      column: relNode?.column ?? entityNode.column,
    });
  }

  const durNode = findChild(qosContainer, "durability");
  const durability = durNode ? childText(durNode, "kind") : undefined;
  if (durability && !VALID_DURABILITY.has(durability.toUpperCase())) {
    diagnostics.push({
      code: "qos.invalidDurability",
      severity: "error",
      message: `Invalid durability kind '${durability}' in ${profileLabel}.`,
      line: durNode?.line ?? entityNode.line,
      column: durNode?.column ?? entityNode.column,
    });
  }

  const histNode = findChild(qosContainer, "history") ?? findChild(entityNode, "historyMemoryPolicy");
  const historyKind = histNode ? childText(histNode, "kind") : undefined;
  const historyDepth = histNode ? parseIntField(childText(histNode, "depth")) : undefined;
  if (historyKind && !VALID_HISTORY.has(historyKind.toUpperCase())) {
    diagnostics.push({
      code: "qos.invalidHistory",
      severity: "error",
      message: `Invalid history kind '${historyKind}' in ${profileLabel}. Expected KEEP_LAST or KEEP_ALL.`,
      line: histNode?.line ?? entityNode.line,
      column: histNode?.column ?? entityNode.column,
    });
  }
  if (historyKind?.toUpperCase().startsWith("KEEP_LAST") && historyDepth !== undefined && historyDepth <= 0) {
    diagnostics.push({
      code: "qos.invalidHistoryDepth",
      severity: "error",
      message: `KEEP_LAST history requires depth >= 1 (found ${historyDepth}) in ${profileLabel}.`,
      line: histNode?.line ?? entityNode.line,
      column: histNode?.column ?? entityNode.column,
    });
  }

  const resNode = findChild(qosContainer, "resource_limits") ?? findChild(entityNode, "resourceLimitsQos");
  const maxSamples = resNode ? parseIntField(childText(resNode, "max_samples")) : undefined;
  const maxInstances = resNode ? parseIntField(childText(resNode, "max_instances")) : undefined;
  const maxSamplesPerInstance = resNode
    ? parseIntField(childText(resNode, "max_samples_per_instance"))
    : undefined;

  if (
    maxSamples !== undefined &&
    maxSamples > 0 &&
    maxSamplesPerInstance !== undefined &&
    maxSamplesPerInstance > 0 &&
    maxSamplesPerInstance > maxSamples
  ) {
    diagnostics.push({
      code: "qos.resourceLimitsInconsistent",
      severity: "error",
      message: `max_samples_per_instance (${maxSamplesPerInstance}) cannot exceed max_samples (${maxSamples}) in ${profileLabel}.`,
      line: resNode?.line ?? entityNode.line,
      column: resNode?.column ?? entityNode.column,
    });
  }

  if (
    historyDepth !== undefined &&
    historyDepth > 0 &&
    maxSamplesPerInstance !== undefined &&
    maxSamplesPerInstance > 0 &&
    historyDepth > maxSamplesPerInstance
  ) {
    diagnostics.push({
      code: "qos.depthExceedsResourceLimits",
      severity: "error",
      message: `history.depth (${historyDepth}) exceeds resource_limits.max_samples_per_instance (${maxSamplesPerInstance}) in ${profileLabel}.`,
      line: resNode?.line ?? histNode?.line ?? entityNode.line,
      column: resNode?.column ?? entityNode.column,
    });
  }

  const deadlineNode = findChild(qosContainer, "deadline");
  const deadlinePeriod = deadlineNode ? parseDuration(findChild(deadlineNode, "period")) : undefined;

  const tbfNode = findChild(qosContainer, "time_based_filter");
  const timeBasedFilterMinSep = tbfNode
    ? parseDuration(findChild(tbfNode, "minimum_separation"))
    : undefined;

  if (deadlinePeriod && timeBasedFilterMinSep && durationToNs(deadlinePeriod) < durationToNs(timeBasedFilterMinSep)) {
    diagnostics.push({
      code: "qos.deadlineLessThanFilter",
      severity: "error",
      message: `deadline.period (${formatDuration(deadlinePeriod)}) cannot be less than time_based_filter.minimum_separation (${formatDuration(timeBasedFilterMinSep)}) in ${profileLabel}.`,
      line: deadlineNode?.line ?? entityNode.line,
      column: deadlineNode?.column ?? entityNode.column,
    });
  }

  const liveNode = findChild(qosContainer, "liveliness");
  const livelinessKind = liveNode ? childText(liveNode, "kind") : undefined;
  const livelinessLeaseDuration = liveNode
    ? parseDuration(findChild(liveNode, "lease_duration"))
    : undefined;
  if (livelinessKind && !VALID_LIVELINESS.has(livelinessKind.toUpperCase())) {
    diagnostics.push({
      code: "qos.invalidLiveliness",
      severity: "error",
      message: `Invalid liveliness kind '${livelinessKind}' in ${profileLabel}.`,
      line: liveNode?.line ?? entityNode.line,
      column: liveNode?.column ?? entityNode.column,
    });
  }
  if (livelinessLeaseDuration && durationToNs(livelinessLeaseDuration) <= 0) {
    diagnostics.push({
      code: "qos.zeroLivelinessLease",
      severity: "error",
      message: `liveliness.lease_duration must be greater than 0 in ${profileLabel}.`,
      line: liveNode?.line ?? entityNode.line,
      column: liveNode?.column ?? entityNode.column,
    });
  }

  const ownNode = findChild(qosContainer, "ownership");
  const ownershipKind = ownNode ? childText(ownNode, "kind") : undefined;
  if (ownershipKind && !VALID_OWNERSHIP.has(ownershipKind.toUpperCase())) {
    diagnostics.push({
      code: "qos.invalidOwnership",
      severity: "error",
      message: `Invalid ownership kind '${ownershipKind}' in ${profileLabel}. Expected SHARED or EXCLUSIVE.`,
      line: ownNode?.line ?? entityNode.line,
      column: ownNode?.column ?? entityNode.column,
    });
  }

  // Common DDS pitfall: TRANSIENT_LOCAL + BEST_EFFORT
  const normRel = normalizeReliability(reliability);
  const normDur = normalizeDurability(durability);
  if (normRel === "BEST_EFFORT" && normDur && normDur !== "VOLATILE") {
    diagnostics.push({
      code: "qos.durabilityWithBestEffort",
      severity: "warning",
      message: `${normDur} durability paired with BEST_EFFORT reliability in ${profileLabel} can drop historical samples for late-joining readers. Prefer RELIABLE.`,
      line: durNode?.line ?? relNode?.line ?? entityNode.line,
      column: durNode?.column ?? entityNode.column,
    });
  }

  return {
    reliability,
    durability,
    historyKind,
    historyDepth,
    maxSamples,
    maxInstances,
    maxSamplesPerInstance,
    deadlinePeriod,
    timeBasedFilterMinSep,
    livelinessKind,
    livelinessLeaseDuration,
    ownershipKind,
    line: entityNode.line,
  };
}

/**
 * Checks DDS Request-vs-Offered (RxO) compatibility between a DataWriter policy and DataReader policy.
 */
export function checkRxoCompatibility(
  writer: DdsQosProfile,
  reader: DdsQosProfile,
): RxoCompatibilityResult {
  const w = writer.dataWriter;
  const r = reader.dataReader;
  const mismatches: RxoMismatch[] = [];
  const warnings: string[] = [];

  if (!w) {
    warnings.push(`Profile '${writer.id}' does not define a DataWriter QoS (using DDS defaults).`);
  }
  if (!r) {
    warnings.push(`Profile '${reader.id}' does not define a DataReader QoS (using DDS defaults).`);
  }

  // 1. Reliability: Offered >= Requested (RELIABLE > BEST_EFFORT)
  const wRel = normalizeReliability(w?.reliability) ?? "RELIABLE";
  const rRel = normalizeReliability(r?.reliability) ?? "BEST_EFFORT";
  if (wRel === "BEST_EFFORT" && rRel === "RELIABLE") {
    mismatches.push({
      policy: "RELIABILITY",
      offered: wRel,
      requested: rRel,
      reason: "A BEST_EFFORT DataWriter cannot match a RELIABLE DataReader.",
    });
  }

  // 2. Durability: Offered >= Requested
  const wDur = normalizeDurability(w?.durability) ?? "VOLATILE";
  const rDur = normalizeDurability(r?.durability) ?? "VOLATILE";
  if ((DURABILITY_RANK[wDur] ?? 0) < (DURABILITY_RANK[rDur] ?? 0)) {
    mismatches.push({
      policy: "DURABILITY",
      offered: wDur,
      requested: rDur,
      reason: `Offered durability (${wDur}) is weaker than requested (${rDur}).`,
    });
  }

  // 3. Deadline: Offered period <= Requested period
  const wDead = w?.deadlinePeriod;
  const rDead = r?.deadlinePeriod;
  const wDeadNs = wDead ? durationToNs(wDead) : Number.POSITIVE_INFINITY;
  const rDeadNs = rDead ? durationToNs(rDead) : Number.POSITIVE_INFINITY;
  if (wDeadNs > rDeadNs) {
    mismatches.push({
      policy: "DEADLINE",
      offered: formatDuration(wDead),
      requested: formatDuration(rDead),
      reason: "Offered deadline period must be <= requested deadline period.",
    });
  }

  // 4. Liveliness: Offered kind >= Requested kind AND offered lease <= requested lease
  const wLive = normalizeLiveliness(w?.livelinessKind) ?? "AUTOMATIC";
  const rLive = normalizeLiveliness(r?.livelinessKind) ?? "AUTOMATIC";
  if ((LIVELINESS_RANK[wLive] ?? 0) < (LIVELINESS_RANK[rLive] ?? 0)) {
    mismatches.push({
      policy: "LIVELINESS (kind)",
      offered: wLive,
      requested: rLive,
      reason: `Offered liveliness kind (${wLive}) is weaker than requested (${rLive}).`,
    });
  }
  const wLeaseNs = w?.livelinessLeaseDuration
    ? durationToNs(w.livelinessLeaseDuration)
    : Number.POSITIVE_INFINITY;
  const rLeaseNs = r?.livelinessLeaseDuration
    ? durationToNs(r.livelinessLeaseDuration)
    : Number.POSITIVE_INFINITY;
  if (wLeaseNs > rLeaseNs) {
    mismatches.push({
      policy: "LIVELINESS (lease_duration)",
      offered: formatDuration(w?.livelinessLeaseDuration),
      requested: formatDuration(r?.livelinessLeaseDuration),
      reason: "Offered liveliness lease_duration must be <= requested lease_duration.",
    });
  }

  // 5. Ownership: Offered == Requested
  const wOwn = normalizeOwnership(w?.ownershipKind) ?? "SHARED";
  const rOwn = normalizeOwnership(r?.ownershipKind) ?? "SHARED";
  if (wOwn !== rOwn) {
    mismatches.push({
      policy: "OWNERSHIP",
      offered: wOwn,
      requested: rOwn,
      reason: `Ownership kind must match exactly (offered ${wOwn} vs requested ${rOwn}).`,
    });
  }

  return {
    compatible: mismatches.length === 0,
    writerProfileId: writer.id,
    readerProfileId: reader.id,
    mismatches,
    warnings,
  };
}

function formatXmlMemberType(member: XmlNode): string {
  const rawType = member.attrs["type"] ?? "unknown";
  let base =
    rawType === "nonBasic" && member.attrs["nonBasicTypeName"]
      ? member.attrs["nonBasicTypeName"]
      : rawType;
  if ((base === "string" || base === "wstring") && member.attrs["stringMaxLength"]) {
    base = `${base}<${member.attrs["stringMaxLength"]}>`;
  }
  if (member.attrs["sequenceMaxLength"]) {
    base = `sequence<${base}, ${member.attrs["sequenceMaxLength"]}>`;
  }
  if (member.attrs["arrayDimensions"]) {
    base = `${base}[${member.attrs["arrayDimensions"]}]`;
  }
  return base;
}

function parseXmlTypesNode(
  container: XmlNode,
  filePath: string,
  modulePrefix: string,
  symbolsOut: IdlSymbol[],
  diagnostics: DomainDiagnostic[],
): void {
  const qualify = (name: string): string => (modulePrefix ? `${modulePrefix}::${name}` : name);

  for (const child of container.children) {
    if (child.localName === "module") {
      const modName = child.attrs["name"];
      if (!modName) continue;
      parseXmlTypesNode(child, filePath, qualify(modName), symbolsOut, diagnostics);
      continue;
    }

    if (child.localName === "struct") {
      const name = child.attrs["name"];
      if (!name) continue;
      const qualifiedName = qualify(name);
      const fields: IdlField[] = [];
      const seenFields = new Set<string>();
      const seenIds = new Map<number, string>();

      for (const m of findChildren(child, "member")) {
        const mName = m.attrs["name"];
        if (!mName) continue;
        const mType = formatXmlMemberType(m);
        const isKey = m.attrs["key"] === "true";
        const isOptional = m.attrs["optional"] === "true";
        const idRaw = m.attrs["id"];
        const memberId = idRaw !== undefined ? Number.parseInt(idRaw, 10) : undefined;

        if (seenFields.has(mName)) {
          diagnostics.push({
            code: "ddsXml.duplicateMember",
            severity: "error",
            message: `Duplicate member '${mName}' in XML struct '${qualifiedName}'.`,
            line: m.line,
            column: m.column,
          });
        } else {
          seenFields.add(mName);
        }

        if (isKey && isOptional) {
          diagnostics.push({
            code: "ddsXml.keyCannotBeOptional",
            severity: "error",
            message: `Member '${mName}' in '${qualifiedName}' cannot be both key="true" and optional="true".`,
            line: m.line,
            column: m.column,
          });
        }

        if (memberId !== undefined && !Number.isNaN(memberId)) {
          const prev = seenIds.get(memberId);
          if (prev) {
            diagnostics.push({
              code: "ddsXml.duplicateMemberId",
              severity: "error",
              message: `Duplicate id="${memberId}" on '${mName}' in '${qualifiedName}' (already used by '${prev}').`,
              line: m.line,
              column: m.column,
            });
          } else {
            seenIds.set(memberId, mName);
          }
        }

        fields.push({
          name: mName,
          type: mType,
          line: m.line,
          column: m.column,
          isKey,
          isOptional,
          memberId: memberId !== undefined && !Number.isNaN(memberId) ? memberId : undefined,
          annotations: [],
        });
      }

      const isNested = child.attrs["nested"] === "true";
      const isTopic = child.attrs["topLevel"] === "true" || (!isNested && fields.some((f) => f.isKey));

      symbolsOut.push({
        kind: "struct",
        name,
        qualifiedName,
        filePath,
        line: child.line,
        column: child.column,
        baseType: child.attrs["baseType"],
        isTopic,
        isNested,
        annotations: [],
        fields,
        enumerators: [],
      });
      continue;
    }

    if (child.localName === "enum") {
      const name = child.attrs["name"];
      if (!name) continue;
      const enumerators = findChildren(child, "enumerator")
        .map((e) => e.attrs["name"])
        .filter((n): n is string => Boolean(n));
      symbolsOut.push({
        kind: "enum",
        name,
        qualifiedName: qualify(name),
        filePath,
        line: child.line,
        column: child.column,
        annotations: [],
        fields: [],
        enumerators,
      });
      continue;
    }

    if (child.localName === "typedef") {
      const name = child.attrs["name"];
      if (!name) continue;
      symbolsOut.push({
        kind: "typedef",
        name,
        qualifiedName: qualify(name),
        filePath,
        line: child.line,
        column: child.column,
        targetType: formatXmlMemberType(child),
        annotations: [],
        fields: [],
        enumerators: [],
      });
      continue;
    }

    if (child.localName === "const") {
      const name = child.attrs["name"];
      if (!name) continue;
      symbolsOut.push({
        kind: "const",
        name,
        qualifiedName: qualify(name),
        filePath,
        line: child.line,
        column: child.column,
        targetType: child.attrs["type"],
        annotations: [],
        fields: [],
        enumerators: [],
      });
    }
  }
}

/**
 * Parses and validates RTI Connext, Fast DDS, or generic DDS XML files (QoS profiles,
 * OMG DDS-XTypes <types>, and <domain_library> <topic> definitions).
 */
export function parseDdsQosXml(source: string, filePath: string): ParsedQosFile {
  const { root, diagnostics: xmlDiagnostics } = parseXmlLite(source);
  if (!root || root.localName !== "dds") {
    return {
      filePath,
      isDdsQos: false,
      profiles: [],
      symbols: [],
      topics: [],
      diagnostics: [],
    };
  }

  const diagnostics: DomainDiagnostic[] = [...xmlDiagnostics];
  const profiles: DdsQosProfile[] = [];
  const symbols: IdlSymbol[] = [];
  const topics: DdsXmlTopic[] = [];

  // 1. RTI Connext style: <dds><qos_library name="..."><qos_profile name="...">
  for (const lib of findChildren(root, "qos_library")) {
    const libName = lib.attrs["name"] ?? "DefaultLibrary";
    for (const prof of findChildren(lib, "qos_profile")) {
      const profName = prof.attrs["name"] ?? "UnnamedProfile";
      const id = `${libName}::${profName}`;
      const dwNode = findChild(prof, "datawriter_qos");
      const drNode = findChild(prof, "datareader_qos");

      const dataWriter = dwNode
        ? extractEntityPolicy(dwNode, diagnostics, `${id} (DataWriter)`)
        : undefined;
      const dataReader = drNode
        ? extractEntityPolicy(drNode, diagnostics, `${id} (DataReader)`)
        : undefined;

      const profile: DdsQosProfile = {
        id,
        library: libName,
        name: profName,
        dialect: "rti",
        filePath,
        line: prof.line,
        isDefault: prof.attrs["is_default_qos"] === "true",
        dataWriter,
        dataReader,
      };
      profiles.push(profile);

      // Intra-profile RxO self-check when a profile defines both writer and reader
      if (dataWriter && dataReader) {
        const rxo = checkRxoCompatibility(profile, profile);
        for (const m of rxo.mismatches) {
          diagnostics.push({
            code: "qos.rxoMismatch",
            severity: "warning",
            message: `RxO mismatch inside profile '${id}' on ${m.policy}: Writer offers ${m.offered}, Reader requests ${m.requested}. ${m.reason}`,
            line: dataReader.line,
            column: 0,
          });
        }
      }
    }
  }

  // 2. Fast DDS style: <dds><profiles><data_writer profile_name="..."> / <data_reader profile_name="...">
  for (const profGroup of findChildren(root, "profiles")) {
    const byName = new Map<string, { line: number; isDefault: boolean; dw?: XmlNode; dr?: XmlNode }>();
    for (const dw of findChildren(profGroup, "data_writer")) {
      const name = dw.attrs["profile_name"] ?? "default_writer";
      const entry = byName.get(name) ?? {
        line: dw.line,
        isDefault: dw.attrs["is_default_profile"] === "true",
      };
      entry.dw = dw;
      byName.set(name, entry);
    }
    for (const dr of findChildren(profGroup, "data_reader")) {
      const name = dr.attrs["profile_name"] ?? "default_reader";
      const entry = byName.get(name) ?? {
        line: dr.line,
        isDefault: dr.attrs["is_default_profile"] === "true",
      };
      entry.dr = dr;
      byName.set(name, entry);
    }

    for (const [name, entry] of byName) {
      const dataWriter = entry.dw
        ? extractEntityPolicy(entry.dw, diagnostics, `${name} (data_writer)`)
        : undefined;
      const dataReader = entry.dr
        ? extractEntityPolicy(entry.dr, diagnostics, `${name} (data_reader)`)
        : undefined;
      const profile: DdsQosProfile = {
        id: name,
        name,
        dialect: "fastdds",
        filePath,
        line: entry.line,
        isDefault: entry.isDefault,
        dataWriter,
        dataReader,
      };
      profiles.push(profile);

      if (dataWriter && dataReader) {
        const rxo = checkRxoCompatibility(profile, profile);
        for (const m of rxo.mismatches) {
          diagnostics.push({
            code: "qos.rxoMismatch",
            severity: "warning",
            message: `RxO mismatch inside Fast DDS profile '${name}' on ${m.policy}: Writer offers ${m.offered}, Reader requests ${m.requested}. ${m.reason}`,
            line: dataReader.line,
            column: 0,
          });
        }
      }
    }
  }

  // 3. OMG DDS-XTypes XML <types> blocks
  for (const typesNode of findChildren(root, "types")) {
    parseXmlTypesNode(typesNode, filePath, "", symbols, diagnostics);
  }

  // 4. RTI Connext Application Creation <domain_library>/<domain> <register_type> & <topic>
  const topicTypeRefs = new Set<string>();
  for (const domLib of findChildren(root, "domain_library")) {
    for (const domain of findChildren(domLib, "domain")) {
      const domainName = domain.attrs["name"];
      const domainIdRaw = domain.attrs["domain_id"];
      const domainId = domainIdRaw !== undefined ? Number.parseInt(domainIdRaw, 10) : undefined;
      const registeredTypes = new Map<string, string>();
      for (const reg of findChildren(domain, "register_type")) {
        const regName = reg.attrs["name"];
        const typeRef = reg.attrs["type_ref"];
        if (regName && typeRef) {
          registeredTypes.set(regName, typeRef);
        }
      }
      for (const topic of findChildren(domain, "topic")) {
        const topicName = topic.attrs["name"];
        const regRef = topic.attrs["register_type_ref"] ?? "";
        if (!topicName) continue;
        const resolvedType = registeredTypes.get(regRef) ?? regRef;
        if (resolvedType) topicTypeRefs.add(resolvedType);
        topics.push({
          name: topicName,
          typeRef: resolvedType || regRef,
          domainName,
          domainId: domainId !== undefined && !Number.isNaN(domainId) ? domainId : undefined,
          filePath,
          line: topic.line,
        });
      }
    }
  }

  // Mark any struct referenced by an XML <topic> as a @topic
  const finalSymbols: IdlSymbol[] = [];
  for (const sym of symbols) {
    if (
      sym.kind === "struct" &&
      !sym.isTopic &&
      (topicTypeRefs.has(sym.qualifiedName) || topicTypeRefs.has(sym.name))
    ) {
      finalSymbols.push({ ...sym, isTopic: true });
    } else {
      finalSymbols.push(sym);
    }
  }

  return {
    filePath,
    isDdsQos: true,
    profiles,
    symbols: finalSymbols,
    topics,
    diagnostics,
  };
}
