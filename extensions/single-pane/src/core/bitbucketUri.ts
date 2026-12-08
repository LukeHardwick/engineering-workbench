export const BITBUCKET_DIFF_SCHEME = "engineering-workbench-bb";

export interface ParsedBitbucketVirtualUri {
  projectKey: string;
  repoSlug: string;
  filePath: string;
  ref: string;
  empty: boolean;
  prId?: number;
  side?: "base" | "head";
}

export function parseBitbucketVirtualUriParts(uri: {
  scheme: string;
  path: string;
  query: string;
}): ParsedBitbucketVirtualUri | undefined {
  if (uri.scheme !== BITBUCKET_DIFF_SCHEME) {
    return undefined;
  }
  const segments = uri.path.replace(/^\/+/, "").split("/");
  const projectKey = segments[0];
  const repoSlug = segments[1];
  const filePath = segments.slice(2).join("/");
  if (!projectKey || !repoSlug || !filePath) {
    return undefined;
  }
  const params = new URLSearchParams(uri.query);
  const rawPrId = params.get("prId");
  const parsedPrId = rawPrId ? Number(rawPrId) : undefined;
  const rawSide = params.get("side");
  return {
    projectKey,
    repoSlug,
    filePath,
    ref: params.get("ref") ?? "HEAD",
    empty: params.get("empty") === "1",
    prId: parsedPrId !== undefined && Number.isFinite(parsedPrId) ? parsedPrId : undefined,
    side: rawSide === "base" || rawSide === "head" ? rawSide : undefined,
  };
}
