import type {
  DomainDiagnostic,
  FomAttribute,
  FomDataType,
  FomDataTypeField,
  FomInteractionClass,
  FomObjectClass,
  FomParameter,
  ParsedFomFile,
} from "../shared/types.js";
import { childText, findChild, findChildren, parseXmlLite, type XmlNode } from "./xmlLite.js";

// IEEE 1516-2010 Standard MIM basic & common data types
const STANDARD_HLA_TYPES = new Set([
  "HLAinteger16BE",
  "HLAinteger32BE",
  "HLAinteger64BE",
  "HLAfloat32BE",
  "HLAfloat64BE",
  "HLAoctetPairBE",
  "HLAinteger16LE",
  "HLAinteger32LE",
  "HLAinteger64LE",
  "HLAfloat32LE",
  "HLAfloat64LE",
  "HLAoctetPairLE",
  "HLAoctet",
  "HLAASCIIchar",
  "HLAunicodeChar",
  "HLAbyte",
  "HLAcount",
  "HLAseconds",
  "HLAmsec",
  "HLAnormalizedFederateHandle",
  "HLAindex",
  "HLAinteger64Time",
  "HLAfloat64Time",
  "HLAboolean",
  "HLAASCIIstring",
  "HLAunicodeString",
  "HLAopaqueData",
  "HLAhandle",
  "HLAlogicalTime",
  "HLAtimeInterval",
  "HLAfederateHandle",
  "HLAobjectClassHandle",
  "HLAinteractionClassHandle",
  "HLAobjectInstanceHandle",
  "HLAattributeHandle",
  "HLAparameterHandle",
  "HLAdimensionHandle",
  "HLAvariableArray",
  "HLAfixedArray",
  "NA",
]);

const VALID_SHARING = new Set(["Publish", "Subscribe", "PublishSubscribe", "Neither"]);
const VALID_ORDER = new Set(["Receive", "TimeStamp"]);

function parseDataTypes(dtNode: XmlNode | undefined, filePath: string): FomDataType[] {
  if (!dtNode) return [];
  const result: FomDataType[] = [];

  const basicGroup = findChild(dtNode, "basicDataRepresentations");
  for (const item of basicGroup ? findChildren(basicGroup, "basicData") : []) {
    const name = childText(item, "name");
    if (!name) continue;
    result.push({
      name,
      category: "basic",
      encoding: childText(item, "encoding"),
      semantics: childText(item, "interpretation"),
      fields: [],
      filePath,
      line: item.line,
    });
  }

  const simpleGroup = findChild(dtNode, "simpleDataTypes");
  for (const item of simpleGroup ? findChildren(simpleGroup, "simpleData") : []) {
    const name = childText(item, "name");
    if (!name) continue;
    result.push({
      name,
      category: "simple",
      representation: childText(item, "representation"),
      units: childText(item, "units"),
      semantics: childText(item, "semantics"),
      fields: [],
      filePath,
      line: item.line,
    });
  }

  const enumGroup = findChild(dtNode, "enumeratedDataTypes");
  for (const item of enumGroup ? findChildren(enumGroup, "enumeratedData") : []) {
    const name = childText(item, "name");
    if (!name) continue;
    const fields: FomDataTypeField[] = findChildren(item, "enumerator").map((e) => ({
      name: childText(e, "name") ?? "(unnamed)",
      value: childText(e, "value"),
      semantics: childText(e, "semantics"),
    }));
    result.push({
      name,
      category: "enumerated",
      representation: childText(item, "representation"),
      semantics: childText(item, "semantics"),
      fields,
      filePath,
      line: item.line,
    });
  }

  const arrayGroup = findChild(dtNode, "arrayDataTypes");
  for (const item of arrayGroup ? findChildren(arrayGroup, "arrayData") : []) {
    const name = childText(item, "name");
    if (!name) continue;
    result.push({
      name,
      category: "array",
      representation: childText(item, "dataType"),
      cardinality: childText(item, "cardinality"),
      encoding: childText(item, "encoding"),
      semantics: childText(item, "semantics"),
      fields: [],
      filePath,
      line: item.line,
    });
  }

  const fixedGroup = findChild(dtNode, "fixedRecordDataTypes");
  for (const item of fixedGroup ? findChildren(fixedGroup, "fixedRecordData") : []) {
    const name = childText(item, "name");
    if (!name) continue;
    const fields: FomDataTypeField[] = findChildren(item, "field").map((f) => ({
      name: childText(f, "name") ?? "(unnamed)",
      dataType: childText(f, "dataType"),
      semantics: childText(f, "semantics"),
    }));
    result.push({
      name,
      category: "fixedRecord",
      encoding: childText(item, "encoding"),
      semantics: childText(item, "semantics"),
      fields,
      filePath,
      line: item.line,
    });
  }

  const variantGroup = findChild(dtNode, "variantRecordDataTypes");
  for (const item of variantGroup ? findChildren(variantGroup, "variantRecordData") : []) {
    const name = childText(item, "name");
    if (!name) continue;
    const fields: FomDataTypeField[] = findChildren(item, "alternative").map((alt) => ({
      name: childText(alt, "name") ?? "(unnamed)",
      dataType: childText(alt, "dataType"),
      value: childText(alt, "enumerator"),
      semantics: childText(alt, "semantics"),
    }));
    result.push({
      name,
      category: "variantRecord",
      representation: childText(item, "dataType"),
      encoding: childText(item, "encoding"),
      semantics: childText(item, "semantics"),
      fields,
      filePath,
      line: item.line,
    });
  }

  return result;
}

function parseObjectClassNode(
  node: XmlNode,
  filePath: string,
  parentQualified: string | undefined,
  inheritedAttrs: readonly FomAttribute[],
  flatOut: FomObjectClass[],
  diagnostics: DomainDiagnostic[],
): FomObjectClass {
  const name = childText(node, "name") ?? "(UnnamedObjectClass)";
  if (!childText(node, "name")) {
    diagnostics.push({
      code: "fom.missingClassName",
      severity: "error",
      message: "<objectClass> is missing a <name> element.",
      line: node.line,
      column: node.column,
    });
  }

  const sharing = childText(node, "sharing");
  if (sharing && !VALID_SHARING.has(sharing)) {
    diagnostics.push({
      code: "fom.invalidSharing",
      severity: "warning",
      message: `Invalid <sharing> value '${sharing}' on objectClass '${name}'. Expected Publish, Subscribe, PublishSubscribe, or Neither.`,
      line: node.line,
      column: node.column,
    });
  }

  const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
  const seenOwn = new Set<string>();
  const ownAttributes: FomAttribute[] = [];

  for (const attrNode of findChildren(node, "attribute")) {
    const attrName = childText(attrNode, "name");
    if (!attrName) {
      diagnostics.push({
        code: "fom.missingAttributeName",
        severity: "error",
        message: `<attribute> in objectClass '${name}' is missing a <name> element.`,
        line: attrNode.line,
        column: attrNode.column,
      });
      continue;
    }
    if (seenOwn.has(attrName)) {
      diagnostics.push({
        code: "fom.duplicateAttribute",
        severity: "error",
        message: `Duplicate attribute '${attrName}' in objectClass '${name}'.`,
        line: attrNode.line,
        column: attrNode.column,
      });
    } else {
      seenOwn.add(attrName);
    }

    const attrSharing = childText(attrNode, "sharing");
    if (attrSharing && !VALID_SHARING.has(attrSharing)) {
      diagnostics.push({
        code: "fom.invalidSharing",
        severity: "warning",
        message: `Invalid <sharing> value '${attrSharing}' on attribute '${name}.${attrName}'.`,
        line: attrNode.line,
        column: attrNode.column,
      });
    }

    const order = childText(attrNode, "order");
    if (order && !VALID_ORDER.has(order)) {
      diagnostics.push({
        code: "fom.invalidOrder",
        severity: "warning",
        message: `Invalid <order> value '${order}' on attribute '${name}.${attrName}'. Expected Receive or TimeStamp.`,
        line: attrNode.line,
        column: attrNode.column,
      });
    }

    ownAttributes.push({
      name: attrName,
      dataType: childText(attrNode, "dataType") ?? "NA",
      updateType: childText(attrNode, "updateType"),
      ownership: childText(attrNode, "ownership"),
      sharing: attrSharing,
      transportation: childText(attrNode, "transportation"),
      order,
      semantics: childText(attrNode, "semantics"),
      declaredIn: name,
      line: attrNode.line,
    });
  }

  const allAttributes: FomAttribute[] = [...inheritedAttrs, ...ownAttributes];
  const children: FomObjectClass[] = [];

  const cls: FomObjectClass = {
    name,
    qualifiedName,
    parentName: parentQualified,
    sharing,
    semantics: childText(node, "semantics"),
    filePath,
    line: node.line,
    ownAttributes,
    allAttributes,
    children,
  };
  flatOut.push(cls);

  for (const child of findChildren(node, "objectClass")) {
    children.push(
      parseObjectClassNode(child, filePath, qualifiedName, allAttributes, flatOut, diagnostics),
    );
  }
  return cls;
}

function parseInteractionClassNode(
  node: XmlNode,
  filePath: string,
  parentQualified: string | undefined,
  inheritedParams: readonly FomParameter[],
  flatOut: FomInteractionClass[],
  diagnostics: DomainDiagnostic[],
): FomInteractionClass {
  const name = childText(node, "name") ?? "(UnnamedInteractionClass)";
  if (!childText(node, "name")) {
    diagnostics.push({
      code: "fom.missingClassName",
      severity: "error",
      message: "<interactionClass> is missing a <name> element.",
      line: node.line,
      column: node.column,
    });
  }

  const sharing = childText(node, "sharing");
  if (sharing && !VALID_SHARING.has(sharing)) {
    diagnostics.push({
      code: "fom.invalidSharing",
      severity: "warning",
      message: `Invalid <sharing> value '${sharing}' on interactionClass '${name}'.`,
      line: node.line,
      column: node.column,
    });
  }

  const order = childText(node, "order");
  if (order && !VALID_ORDER.has(order)) {
    diagnostics.push({
      code: "fom.invalidOrder",
      severity: "warning",
      message: `Invalid <order> value '${order}' on interactionClass '${name}'. Expected Receive or TimeStamp.`,
      line: node.line,
      column: node.column,
    });
  }

  const qualifiedName = parentQualified ? `${parentQualified}.${name}` : name;
  const seenOwn = new Set<string>();
  const ownParameters: FomParameter[] = [];

  for (const paramNode of findChildren(node, "parameter")) {
    const paramName = childText(paramNode, "name");
    if (!paramName) {
      diagnostics.push({
        code: "fom.missingParameterName",
        severity: "error",
        message: `<parameter> in interactionClass '${name}' is missing a <name> element.`,
        line: paramNode.line,
        column: paramNode.column,
      });
      continue;
    }
    if (seenOwn.has(paramName)) {
      diagnostics.push({
        code: "fom.duplicateParameter",
        severity: "error",
        message: `Duplicate parameter '${paramName}' in interactionClass '${name}'.`,
        line: paramNode.line,
        column: paramNode.column,
      });
    } else {
      seenOwn.add(paramName);
    }

    ownParameters.push({
      name: paramName,
      dataType: childText(paramNode, "dataType") ?? "NA",
      semantics: childText(paramNode, "semantics"),
      declaredIn: name,
      line: paramNode.line,
    });
  }

  const allParameters: FomParameter[] = [...inheritedParams, ...ownParameters];
  const children: FomInteractionClass[] = [];

  const cls: FomInteractionClass = {
    name,
    qualifiedName,
    parentName: parentQualified,
    sharing,
    transportation: childText(node, "transportation"),
    order,
    semantics: childText(node, "semantics"),
    filePath,
    line: node.line,
    ownParameters,
    allParameters,
    children,
  };
  flatOut.push(cls);

  for (const child of findChildren(node, "interactionClass")) {
    children.push(
      parseInteractionClassNode(child, filePath, qualifiedName, allParameters, flatOut, diagnostics),
    );
  }
  return cls;
}

/**
 * Parses and validates an HLA IEEE 1516-2010 (Evolved) / RPR-FOM XML file.
 */
export function parseHlaFomXml(
  source: string,
  filePath: string,
  knownExternalDataTypes?: ReadonlySet<string>,
): ParsedFomFile {
  const { root, diagnostics: xmlDiagnostics } = parseXmlLite(source);
  if (!root || root.localName !== "objectModel") {
    return {
      filePath,
      isHlaFom: false,
      modelName: "",
      objectClasses: [],
      flatObjectClasses: [],
      interactionClasses: [],
      flatInteractionClasses: [],
      dataTypes: [],
      diagnostics: [],
    };
  }

  const diagnostics: DomainDiagnostic[] = [...xmlDiagnostics];
  const ident = findChild(root, "modelIdentification");
  const modelName = (ident ? childText(ident, "name") : undefined) ?? filePath.split(/[\\/]/).pop() ?? "HLA FOM";
  const modelVersion = ident ? childText(ident, "version") : undefined;

  const dataTypes = parseDataTypes(findChild(root, "dataTypes"), filePath);

  const flatObjectClasses: FomObjectClass[] = [];
  const objectsNode = findChild(root, "objects");
  const objectClasses: FomObjectClass[] = objectsNode
    ? findChildren(objectsNode, "objectClass").map((n) =>
        parseObjectClassNode(n, filePath, undefined, [], flatObjectClasses, diagnostics),
      )
    : [];

  const flatInteractionClasses: FomInteractionClass[] = [];
  const interactionsNode = findChild(root, "interactions");
  const interactionClasses: FomInteractionClass[] = interactionsNode
    ? findChildren(interactionsNode, "interactionClass").map((n) =>
        parseInteractionClassNode(n, filePath, undefined, [], flatInteractionClasses, diagnostics),
      )
    : [];

  // Validate dataType references across attributes & parameters
  const knownTypes = new Set<string>(STANDARD_HLA_TYPES);
  for (const dt of dataTypes) knownTypes.add(dt.name);
  if (knownExternalDataTypes) {
    for (const ext of knownExternalDataTypes) knownTypes.add(ext);
  }

  for (const obj of flatObjectClasses) {
    for (const attr of obj.ownAttributes) {
      if (attr.dataType && !knownTypes.has(attr.dataType)) {
        diagnostics.push({
          code: "fom.unknownDataType",
          severity: "warning",
          message: `Attribute '${obj.name}.${attr.name}' references dataType '${attr.dataType}', which is not declared in this FOM module.`,
          line: attr.line,
          column: 0,
        });
      }
    }
  }

  for (const inter of flatInteractionClasses) {
    for (const param of inter.ownParameters) {
      if (param.dataType && !knownTypes.has(param.dataType)) {
        diagnostics.push({
          code: "fom.unknownDataType",
          severity: "warning",
          message: `Parameter '${inter.name}.${param.name}' references dataType '${param.dataType}', which is not declared in this FOM module.`,
          line: param.line,
          column: 0,
        });
      }
    }
  }

  return {
    filePath,
    isHlaFom: true,
    modelName,
    modelVersion,
    objectClasses,
    flatObjectClasses,
    interactionClasses,
    flatInteractionClasses,
    dataTypes,
    diagnostics,
  };
}

export interface MergedFomModel {
  readonly objectClasses: readonly FomObjectClass[];
  readonly interactionClasses: readonly FomInteractionClass[];
  readonly dataTypes: readonly FomDataType[];
}

/**
 * Merges multiple HLA FOM modules (e.g. RPR-Foundation + RPR-Physical + RPR-Warfare + custom
 * extensions) into a unified inheritance graph so classes are deduplicated and cross-module
 * inherited attributes/parameters are accurately computed.
 */
export function mergeFomModules(fomFiles: readonly ParsedFomFile[]): MergedFomModel {
  interface ObjAccum {
    name: string;
    qualifiedName: string;
    parentName?: string;
    sharing?: string;
    semantics?: string;
    filePath: string;
    line: number;
    ownAttributes: FomAttribute[];
    childKeys: Set<string>;
  }

  const objMap = new Map<string, ObjAccum>();
  const rootObjKeys: string[] = [];

  for (const fom of fomFiles) {
    for (const cls of fom.flatObjectClasses) {
      let acc = objMap.get(cls.qualifiedName);
      if (!acc) {
        acc = {
          name: cls.name,
          qualifiedName: cls.qualifiedName,
          parentName: cls.parentName,
          sharing: cls.sharing,
          semantics: cls.semantics,
          filePath: cls.filePath,
          line: cls.line,
          ownAttributes: [...cls.ownAttributes],
          childKeys: new Set(),
        };
        objMap.set(cls.qualifiedName, acc);
        if (!cls.parentName) {
          rootObjKeys.push(cls.qualifiedName);
        }
      } else {
        // Prefer the module that actually declares attributes or semantics as the primary jump target
        if (acc.ownAttributes.length === 0 && cls.ownAttributes.length > 0) {
          acc.filePath = cls.filePath;
          acc.line = cls.line;
        }
        if (!acc.semantics && cls.semantics) acc.semantics = cls.semantics;
        if (!acc.sharing && cls.sharing) acc.sharing = cls.sharing;
        acc.ownAttributes.push(...cls.ownAttributes);
      }

      if (cls.parentName) {
        const parent = objMap.get(cls.parentName);
        if (parent) parent.childKeys.add(cls.qualifiedName);
      }
    }
  }

  // Ensure parent -> child links are wired even if a child module was iterated before its parent
  for (const acc of objMap.values()) {
    if (acc.parentName) {
      const parent = objMap.get(acc.parentName);
      if (parent) parent.childKeys.add(acc.qualifiedName);
    }
  }

  const mergedObjects: FomObjectClass[] = [];
  const visitObj = (key: string, inherited: readonly FomAttribute[]): FomObjectClass | undefined => {
    const acc = objMap.get(key);
    if (!acc) return undefined;
    const allAttributes = [...inherited, ...acc.ownAttributes];
    const children: FomObjectClass[] = [];
    const built: FomObjectClass = {
      name: acc.name,
      qualifiedName: acc.qualifiedName,
      parentName: acc.parentName,
      sharing: acc.sharing,
      semantics: acc.semantics,
      filePath: acc.filePath,
      line: acc.line,
      ownAttributes: acc.ownAttributes,
      allAttributes,
      children,
    };
    mergedObjects.push(built);
    for (const childKey of acc.childKeys) {
      const child = visitObj(childKey, allAttributes);
      if (child) children.push(child);
    }
    return built;
  };
  for (const rootKey of rootObjKeys) {
    visitObj(rootKey, []);
  }

  // Merge interaction classes
  interface InterAccum {
    name: string;
    qualifiedName: string;
    parentName?: string;
    sharing?: string;
    transportation?: string;
    order?: string;
    semantics?: string;
    filePath: string;
    line: number;
    ownParameters: FomParameter[];
    childKeys: Set<string>;
  }

  const interMap = new Map<string, InterAccum>();
  const rootInterKeys: string[] = [];

  for (const fom of fomFiles) {
    for (const cls of fom.flatInteractionClasses) {
      let acc = interMap.get(cls.qualifiedName);
      if (!acc) {
        acc = {
          name: cls.name,
          qualifiedName: cls.qualifiedName,
          parentName: cls.parentName,
          sharing: cls.sharing,
          transportation: cls.transportation,
          order: cls.order,
          semantics: cls.semantics,
          filePath: cls.filePath,
          line: cls.line,
          ownParameters: [...cls.ownParameters],
          childKeys: new Set(),
        };
        interMap.set(cls.qualifiedName, acc);
        if (!cls.parentName) {
          rootInterKeys.push(cls.qualifiedName);
        }
      } else {
        if (acc.ownParameters.length === 0 && cls.ownParameters.length > 0) {
          acc.filePath = cls.filePath;
          acc.line = cls.line;
        }
        if (!acc.semantics && cls.semantics) acc.semantics = cls.semantics;
        if (!acc.sharing && cls.sharing) acc.sharing = cls.sharing;
        if (!acc.transportation && cls.transportation) acc.transportation = cls.transportation;
        if (!acc.order && cls.order) acc.order = cls.order;
        acc.ownParameters.push(...cls.ownParameters);
      }

      if (cls.parentName) {
        const parent = interMap.get(cls.parentName);
        if (parent) parent.childKeys.add(cls.qualifiedName);
      }
    }
  }

  for (const acc of interMap.values()) {
    if (acc.parentName) {
      const parent = interMap.get(acc.parentName);
      if (parent) parent.childKeys.add(acc.qualifiedName);
    }
  }

  const mergedInteractions: FomInteractionClass[] = [];
  const visitInter = (
    key: string,
    inherited: readonly FomParameter[],
  ): FomInteractionClass | undefined => {
    const acc = interMap.get(key);
    if (!acc) return undefined;
    const allParameters = [...inherited, ...acc.ownParameters];
    const children: FomInteractionClass[] = [];
    const built: FomInteractionClass = {
      name: acc.name,
      qualifiedName: acc.qualifiedName,
      parentName: acc.parentName,
      sharing: acc.sharing,
      transportation: acc.transportation,
      order: acc.order,
      semantics: acc.semantics,
      filePath: acc.filePath,
      line: acc.line,
      ownParameters: acc.ownParameters,
      allParameters,
      children,
    };
    mergedInteractions.push(built);
    for (const childKey of acc.childKeys) {
      const child = visitInter(childKey, allParameters);
      if (child) children.push(child);
    }
    return built;
  };
  for (const rootKey of rootInterKeys) {
    visitInter(rootKey, []);
  }

  // Deduplicate data types by name
  const dtMap = new Map<string, FomDataType>();
  for (const fom of fomFiles) {
    for (const dt of fom.dataTypes) {
      if (!dtMap.has(dt.name)) {
        dtMap.set(dt.name, dt);
      }
    }
  }

  return {
    objectClasses: mergedObjects,
    interactionClasses: mergedInteractions,
    dataTypes: [...dtMap.values()],
  };
}
