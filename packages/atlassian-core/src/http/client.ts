import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { buildAuthHeaders } from "../auth/headers.js";
import type { ServerConnectionConfig } from "../models/types.js";

export class HttpError extends Error {
  readonly statusCode: number;
  readonly responseBody: string;

  constructor(statusCode: number, statusMessage: string, responseBody: string) {
    super(`HTTP ${statusCode} ${statusMessage}: ${responseBody.slice(0, 300)}`);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.responseBody = responseBody;
  }
}

export function isAuthError(err: unknown): boolean {
  return err instanceof HttpError && (err.statusCode === 401 || err.statusCode === 403);
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

/**
 * Zero-dependency HTTP/HTTPS client using Node built-ins.
 * Supports custom corporate CA certificates (.pem), opt-in TLS override, and AbortSignal.
 */
export class CorporateHttpClient {
  private readonly baseUrl: URL;
  private readonly authHeaders: Record<string, string>;
  private readonly timeoutMs: number;
  private readonly httpsAgent?: https.Agent;

  constructor(config: ServerConnectionConfig) {
    const normalized = config.baseUrl.endsWith("/") ? config.baseUrl : `${config.baseUrl}/`;
    this.baseUrl = new URL(normalized);
    this.authHeaders = buildAuthHeaders(config.auth);
    this.timeoutMs = config.timeoutMs ?? 15_000;

    if (this.baseUrl.protocol === "https:") {
      const ca = config.tls?.caCertPath ? fs.readFileSync(config.tls.caCertPath) : undefined;
      this.httpsAgent = new https.Agent({
        keepAlive: true,
        ca,
        rejectUnauthorized: config.tls?.rejectUnauthorized ?? true,
      });
    }
  }

  async requestJson<T>(options: RequestOptions): Promise<T> {
    const raw = await this.requestRaw(options);
    if (!raw.trim()) {
      return undefined as T;
    }
    return JSON.parse(raw) as T;
  }

  requestRaw(options: RequestOptions): Promise<string> {
    const cleanPath = options.path.startsWith("/") ? options.path.slice(1) : options.path;
    const url = new URL(cleanPath, this.baseUrl);
    const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...this.authHeaders,
      ...options.headers,
    };
    if (payload !== undefined) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(Buffer.byteLength(payload, "utf8"));
    }

    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;

    return new Promise<string>((resolve, reject) => {
      if (options.signal?.aborted) {
        reject(new Error("Request aborted"));
        return;
      }

      const req = transport.request(
        url,
        {
          method: options.method ?? "GET",
          headers,
          timeout: this.timeoutMs,
          agent: isHttps ? this.httpsAgent : undefined,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            const status = res.statusCode ?? 0;
            if (status >= 200 && status < 300) {
              resolve(text);
            } else {
              reject(new HttpError(status, res.statusMessage ?? "Error", text));
            }
          });
        },
      );

      const onAbort = () => {
        req.destroy(new Error("Request aborted"));
      };

      if (options.signal) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      req.on("timeout", () => {
        req.destroy(new Error(`Request timed out after ${this.timeoutMs}ms`));
      });

      req.on("error", (err) => {
        options.signal?.removeEventListener("abort", onAbort);
        reject(err);
      });

      req.on("close", () => {
        options.signal?.removeEventListener("abort", onAbort);
      });

      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  }

  dispose(): void {
    this.httpsAgent?.destroy();
  }
}
