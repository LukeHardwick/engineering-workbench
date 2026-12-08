import type { AuthConfig } from "../models/types.js";

/**
 * Produces HTTP headers for self-hosted Atlassian Server / Data Center.
 * Supports PAT (Bearer), Basic Auth, Custom Header, or Session Cookie (SSO fallback).
 */
export function buildAuthHeaders(auth: AuthConfig): Record<string, string> {
  switch (auth.type) {
    case "pat":
      return { Authorization: `Bearer ${auth.token}` };
    case "basic": {
      const encoded = Buffer.from(`${auth.username}:${auth.password}`, "utf8").toString("base64");
      return { Authorization: `Basic ${encoded}` };
    }
    case "header":
      return { [auth.headerName]: auth.headerValue };
    case "cookie":
      return { Cookie: auth.cookie };
  }
}
