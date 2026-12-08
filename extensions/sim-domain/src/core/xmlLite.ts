import type { DomainDiagnostic } from "../shared/types.js";

export interface XmlNode {
  readonly tag: string;
  readonly localName: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: XmlNode[];
  text: string;
  readonly line: number;
  readonly column: number;
}

export interface XmlParseResult {
  readonly root?: XmlNode;
  readonly diagnostics: readonly DomainDiagnostic[];
}

function stripNamespace(tag: string): string {
  const idx = tag.indexOf(":");
  return idx >= 0 ? tag.slice(idx + 1) : tag;
}

function decodeEntities(raw: string): string {
  return raw
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(raw)) !== null) {
    const key = match[1];
    const value = match[2] ?? match[3] ?? "";
    if (key) {
      attrs[key] = decodeEntities(value);
    }
  }
  return attrs;
}

/**
 * Lightweight, zero-dependency XML parser that tracks 0-based line/column positions
 * for diagnostics and go-to-definition across DDS QoS XML and HLA FOM XML files.
 */
export function parseXmlLite(source: string): XmlParseResult {
  const diagnostics: DomainDiagnostic[] = [];
  const stack: XmlNode[] = [];
  let root: XmlNode | undefined;

  let i = 0;
  let line = 0;
  let column = 0;
  const len = source.length;

  const advanceTo = (targetIndex: number): number => {
    let cursor = i;
    while (cursor < targetIndex && cursor < len) {
      if (source.charCodeAt(cursor) === 10) {
        line++;
        column = 0;
      } else {
        column++;
      }
      cursor++;
    }
    return cursor;
  };

  while (i < len) {
    const lt = source.indexOf("<", i);
    if (lt < 0) {
      const trailing = source.slice(i);
      const top = stack[stack.length - 1];
      if (top && trailing.trim()) {
        top.text += decodeEntities(trailing);
      }
      break;
    }

    if (lt > i) {
      const textChunk = source.slice(i, lt);
      const top = stack[stack.length - 1];
      if (top) {
        top.text += decodeEntities(textChunk);
      }
      i = advanceTo(lt);
    }

    const startLine = line;
    const startCol = column;

    // Comment <!-- ... -->
    if (source.startsWith("<!--", i)) {
      const end = source.indexOf("-->", i + 4);
      if (end < 0) {
        diagnostics.push({
          code: "xml.unclosedComment",
          severity: "error",
          message: "Unclosed XML comment.",
          line: startLine,
          column: startCol,
        });
        break;
      }
      i = advanceTo(end + 3);
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (source.startsWith("<![CDATA[", i)) {
      const end = source.indexOf("]]>", i + 9);
      if (end < 0) {
        diagnostics.push({
          code: "xml.unclosedCdata",
          severity: "error",
          message: "Unclosed CDATA section.",
          line: startLine,
          column: startCol,
        });
        break;
      }
      const top = stack[stack.length - 1];
      if (top) {
        top.text += source.slice(i + 9, end);
      }
      i = advanceTo(end + 3);
      continue;
    }

    // Processing instruction <? ... ?> or DOCTYPE <! ... >
    if (source.startsWith("<?", i)) {
      const end = source.indexOf("?>", i + 2);
      if (end < 0) {
        diagnostics.push({
          code: "xml.unclosedPi",
          severity: "error",
          message: "Unclosed XML processing instruction.",
          line: startLine,
          column: startCol,
        });
        break;
      }
      i = advanceTo(end + 2);
      continue;
    }
    if (source.startsWith("<!", i)) {
      const end = source.indexOf(">", i + 2);
      if (end < 0) break;
      i = advanceTo(end + 1);
      continue;
    }

    // Find tag end '>' respecting quoted attribute values
    let gt = -1;
    let quote: string | null = null;
    for (let j = i + 1; j < len; j++) {
      const ch = source[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === "\"" || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        gt = j;
        break;
      }
    }

    if (gt < 0) {
      diagnostics.push({
        code: "xml.unclosedTag",
        severity: "error",
        message: "Unclosed XML tag.",
        line: startLine,
        column: startCol,
      });
      break;
    }

    const rawTag = source.slice(i + 1, gt).trim();
    i = advanceTo(gt + 1);

    if (!rawTag) continue;

    // Closing tag </name>
    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim();
      const top = stack[stack.length - 1];
      if (!top) {
        diagnostics.push({
          code: "xml.unexpectedClose",
          severity: "error",
          message: `Unexpected closing tag </${closeName}> with no matching open tag.`,
          line: startLine,
          column: startCol,
        });
        continue;
      }
      if (top.tag !== closeName) {
        diagnostics.push({
          code: "xml.mismatchedTag",
          severity: "error",
          message: `Mismatched closing tag </${closeName}>; expected </${top.tag}> (opened on line ${top.line + 1}).`,
          line: startLine,
          column: startCol,
        });
        // Attempt recovery if matching tag exists higher on the stack
        const matchIdx = stack.findLastIndex((n) => n.tag === closeName);
        if (matchIdx >= 0) {
          stack.length = matchIdx;
        }
      } else {
        stack.pop();
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = tagBody.search(/\s/);
    const tagName = spaceIdx >= 0 ? tagBody.slice(0, spaceIdx) : tagBody;
    const attrPart = spaceIdx >= 0 ? tagBody.slice(spaceIdx + 1) : "";

    const node: XmlNode = {
      tag: tagName,
      localName: stripNamespace(tagName),
      attrs: parseAttributes(attrPart),
      children: [],
      text: "",
      line: startLine,
      column: startCol,
    };

    const parent = stack[stack.length - 1];
    if (parent) {
      parent.children.push(node);
    } else if (!root) {
      root = node;
    }

    if (!selfClosing) {
      stack.push(node);
    }
  }

  for (const unclosed of stack) {
    diagnostics.push({
      code: "xml.unclosedElement",
      severity: "error",
      message: `Unclosed XML element <${unclosed.tag}>.`,
      line: unclosed.line,
      column: unclosed.column,
    });
  }

  return { root, diagnostics };
}

export function findChild(node: XmlNode, localName: string): XmlNode | undefined {
  return node.children.find((c) => c.localName === localName);
}

export function findChildren(node: XmlNode, localName: string): XmlNode[] {
  return node.children.filter((c) => c.localName === localName);
}

export function childText(node: XmlNode, localName: string): string | undefined {
  const child = findChild(node, localName);
  if (!child) return undefined;
  const trimmed = child.text.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
