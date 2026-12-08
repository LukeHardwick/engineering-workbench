import * as vscode from "vscode";
import type { ProviderBundle } from "../config/settings.js";
import {
  BITBUCKET_DIFF_SCHEME,
  parseBitbucketVirtualUriParts,
  type ParsedBitbucketVirtualUri,
} from "../core/bitbucketUri.js";

export { BITBUCKET_DIFF_SCHEME, type ParsedBitbucketVirtualUri };

/**
 * Builds a virtual URI for a Bitbucket file at a specific commit or branch.
 * Format: engineering-workbench-bb:/{projectKey}/{repoSlug}/{filePath}?ref={ref}&empty={0|1}
 */
export function buildBitbucketVirtualUri(
  projectKey: string,
  repoSlug: string,
  filePath: string,
  ref: string,
  empty = false,
  prId?: number,
  side?: "base" | "head",
): vscode.Uri {
  const cleanPath = filePath.startsWith("/") ? filePath.slice(1) : filePath;
  const queryParams: Record<string, string> = { ref, empty: empty ? "1" : "0" };
  if (prId !== undefined) queryParams.prId = String(prId);
  if (side) queryParams.side = side;
  const query = new URLSearchParams(queryParams).toString();
  return vscode.Uri.from({
    scheme: BITBUCKET_DIFF_SCHEME,
    path: `/${projectKey}/${repoSlug}/${cleanPath}`,
    query,
  });
}

export function parseBitbucketVirtualUri(uri: vscode.Uri): ParsedBitbucketVirtualUri | undefined {
  return parseBitbucketVirtualUriParts(uri);
}

/**
 * Serves Bitbucket Server file contents directly to VS Code's native diff viewer
 * with zero local Git clone or checkout required (works across 30+ repos).
 */
export class BitbucketDiffContentProvider implements vscode.TextDocumentContentProvider {
  private bundle: ProviderBundle;

  constructor(bundle: ProviderBundle) {
    this.bundle = bundle;
  }

  updateBundle(bundle: ProviderBundle): void {
    this.bundle = bundle;
  }

  async provideTextDocumentContent(
    uri: vscode.Uri,
    token: vscode.CancellationToken,
  ): Promise<string> {
    const params = new URLSearchParams(uri.query);
    if (params.get("empty") === "1") {
      return "";
    }

    const ref = params.get("ref") ?? "HEAD";
    const segments = uri.path.replace(/^\/+/, "").split("/");
    const projectKey = segments[0];
    const repoSlug = segments[1];
    const filePath = segments.slice(2).join("/");

    if (!projectKey || !repoSlug || !filePath) {
      return "";
    }

    const controller = new AbortController();
    const cancelSub = token.onCancellationRequested(() => controller.abort());
    try {
      return await this.bundle.bitbucket.getFileContentAtRef(
        projectKey,
        repoSlug,
        filePath,
        ref,
        controller.signal,
      );
    } finally {
      cancelSub.dispose();
    }
  }
}
