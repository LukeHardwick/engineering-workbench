import { TtlCache } from "../cache/ttlCache.js";
import { CorporateHttpClient, HttpError } from "../http/client.js";
import type {
  ConnectionHealthResult,
  CreateJiraIssueInput,
  JiraBoardColumn,
  JiraBoardData,
  JiraBoardSummary,
  JiraComment,
  JiraCreateFieldMeta,
  JiraFieldInputType,
  JiraIssue,
  JiraIssueTypeMeta,
  JiraProjectSummary,
  JiraTransition,
  JiraTransitionField,
  ServerConnectionConfig,
} from "../models/types.js";
import type { JiraProvider } from "./types.js";

interface RawJiraIssue {
  key: string;
  fields: {
    summary?: string;
    description?: string | null;
    status?: {
      name?: string;
      statusCategory?: { key?: string };
    };
    priority?: { name?: string };
    issuetype?: { name?: string };
    assignee?: { name?: string; displayName?: string; emailAddress?: string } | null;
    reporter?: { name?: string; displayName?: string; emailAddress?: string } | null;
    epic?: { key?: string; name?: string } | null;
    parent?: { key?: string; fields?: { summary?: string } } | null;
    labels?: string[];
    updated?: string;
    comment?: {
      comments?: Array<{
        id: string;
        author?: { displayName?: string };
        body?: string;
        created?: string;
      }>;
    };
  };
}

interface RawJiraSearchResponse {
  issues: RawJiraIssue[];
}

interface RawJiraMyself {
  name?: string;
  displayName?: string;
}

interface RawJiraTransitionField {
  required?: boolean;
  name?: string;
  schema?: { type?: string; items?: string };
  allowedValues?: Array<{ name?: string; value?: string }>;
}

interface RawJiraTransitionsResponse {
  transitions: Array<{
    id: string;
    name: string;
    to?: { name?: string; statusCategory?: { key?: string } };
    fields?: Record<string, RawJiraTransitionField>;
  }>;
}

interface RawAgileBoard {
  id: number;
  name: string;
  type: string;
}

interface RawAgileBoardConfig {
  columnConfig?: {
    columns?: Array<{
      name: string;
      statuses?: Array<{ id: string }>;
    }>;
  };
}

interface RawJiraStatus {
  id: string;
  name: string;
  statusCategory?: { key?: string };
}

interface RawAgileSprint {
  id: number;
  name: string;
  state: string;
}

const DEFAULT_JQL = "assignee = currentUser() AND resolution = Unresolved ORDER BY updated DESC";
const LIST_TTL_MS = 60_000;
const ISSUE_TTL_MS = 5 * 60_000;
const BOARD_TTL_MS = 45_000;

function mapStatusCategory(key?: string): "todo" | "inprogress" | "done" {
  return key === "done" ? "done" : key === "indeterminate" ? "inprogress" : "todo";
}

export function mapJiraIssue(raw: RawJiraIssue, baseUrl: string): JiraIssue {
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const statusCategory = mapStatusCategory(raw.fields.status?.statusCategory?.key);

  const comments: JiraComment[] | undefined = raw.fields.comment?.comments?.map((c) => ({
    id: c.id,
    author: c.author?.displayName ?? "Unknown",
    body: c.body ?? "",
    created: c.created ?? "",
  }));

  return {
    key: raw.key,
    summary: raw.fields.summary ?? "(No summary)",
    description: raw.fields.description ?? "",
    status: raw.fields.status?.name ?? "Unknown",
    statusCategory,
    priority: raw.fields.priority?.name ?? "Medium",
    issueType: raw.fields.issuetype?.name ?? "Task",
    assignee: raw.fields.assignee
      ? {
          username: raw.fields.assignee.name ?? "",
          displayName: raw.fields.assignee.displayName ?? "Unassigned",
          email: raw.fields.assignee.emailAddress,
        }
      : undefined,
    reporter: raw.fields.reporter
      ? {
          username: raw.fields.reporter.name ?? "",
          displayName: raw.fields.reporter.displayName ?? "Unknown",
          email: raw.fields.reporter.emailAddress,
        }
      : undefined,
    epicKey:
      raw.fields.epic?.key ??
      (raw.fields.issuetype?.name?.toLowerCase().includes("sub")
        ? undefined
        : raw.fields.parent?.key),
    epicName:
      raw.fields.epic?.name ??
      (raw.fields.issuetype?.name?.toLowerCase().includes("sub")
        ? undefined
        : raw.fields.parent?.fields?.summary),
    parentKey: raw.fields.parent?.key,
    parentSummary: raw.fields.parent?.fields?.summary,
    labels: raw.fields.labels ?? [],
    updated: raw.fields.updated ?? "",
    browseUrl: `${normalizedBase}/browse/${raw.key}`,
    comments,
  };
}

const EPIC_LINK_CUSTOM_SCHEMA = "com.pyxis.greenhopper.jira:gh-epic-link";

/**
 * Jira Server / Data Center client using REST API v2 + Agile REST API 1.0.
 */
export class JiraServerProvider implements JiraProvider {
  readonly mode = "live" as const;
  private readonly http: CorporateHttpClient;
  private readonly baseUrl: string;
  private readonly cache = new TtlCache(250);
  private epicLinkFieldKey?: string | null;

  constructor(config: ServerConnectionConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.http = new CorporateHttpClient(config);
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionHealthResult> {
    const start = performance.now();
    try {
      const me = await this.http.requestJson<RawJiraMyself>({
        path: "/rest/api/2/myself",
        signal,
      });
      return {
        service: "jira",
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        userDisplayName: me.displayName ?? me.name,
      };
    } catch (err) {
      return {
        service: "jira",
        ok: false,
        latencyMs: Math.round(performance.now() - start),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async listMyIssues(jql = DEFAULT_JQL, signal?: AbortSignal): Promise<JiraIssue[]> {
    const cacheKey = `jira:list:${jql}`;
    return this.cache.getOrLoad(
      cacheKey,
      LIST_TTL_MS,
      async () => {
        const params = new URLSearchParams({
          jql,
          maxResults: "40",
          fields:
            "summary,description,status,priority,issuetype,assignee,reporter,parent,labels,updated",
        });
        const res = await this.http.requestJson<RawJiraSearchResponse>({
          path: `/rest/api/2/search?${params.toString()}`,
        });
        return res.issues.map((raw) => mapJiraIssue(raw, this.baseUrl));
      },
      signal,
    );
  }

  async getIssue(issueKey: string, signal?: AbortSignal): Promise<JiraIssue | undefined> {
    const key = issueKey.toUpperCase();
    return this.cache.getOrLoad(
      `jira:detail:${key}`,
      ISSUE_TTL_MS,
      async () => {
        try {
          const raw = await this.http.requestJson<RawJiraIssue>({
            path: `/rest/api/2/issue/${encodeURIComponent(key)}?fields=summary,description,status,priority,issuetype,assignee,reporter,parent,labels,updated,comment`,
          });
          return mapJiraIssue(raw, this.baseUrl);
        } catch (err) {
          if (err instanceof HttpError && err.statusCode === 404) {
            return undefined;
          }
          throw err;
        }
      },
      signal,
    );
  }

  async getTransitions(issueKey: string, signal?: AbortSignal): Promise<JiraTransition[]> {
    const res = await this.http.requestJson<RawJiraTransitionsResponse>({
      path: `/rest/api/2/issue/${encodeURIComponent(issueKey)}/transitions?expand=transitions.fields`,
      signal,
    });
    return res.transitions.map((t) => {
      const requiredFields: JiraTransitionField[] = [];
      for (const [key, field] of Object.entries(t.fields ?? {})) {
        if (field.required) {
          requiredFields.push({
            key,
            name: field.name ?? key,
            required: true,
            allowedValues: field.allowedValues
              ?.map((v) => v.name ?? v.value)
              .filter((v): v is string => Boolean(v)),
            schemaType: field.schema?.type,
            schemaItems: field.schema?.items,
          });
        }
      }
      return {
        id: t.id,
        name: t.name,
        toStatus: t.to?.name ?? t.name,
        toCategory: mapStatusCategory(t.to?.statusCategory?.key),
        requiredFields,
      };
    });
  }

  async transitionIssue(
    issueKey: string,
    transitionId: string,
    fields?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<void> {
    const body: Record<string, unknown> = { transition: { id: transitionId } };
    if (fields && Object.keys(fields).length > 0) {
      body.fields = fields;
    }
    await this.http.requestRaw({
      method: "POST",
      path: `/rest/api/2/issue/${encodeURIComponent(issueKey)}/transitions`,
      body,
      signal,
    });
    this.invalidateCache();
  }

  async addComment(issueKey: string, body: string, signal?: AbortSignal): Promise<void> {
    await this.http.requestRaw({
      method: "POST",
      path: `/rest/api/2/issue/${encodeURIComponent(issueKey)}/comment`,
      body: { body },
      signal,
    });
    this.cache.invalidate(`jira:detail:${issueKey.toUpperCase()}`);
  }

  async listBoards(signal?: AbortSignal): Promise<JiraBoardSummary[]> {
    return this.cache.getOrLoad(
      "jira:boards",
      ISSUE_TTL_MS,
      async () => {
        const res = await this.http.requestJson<{ values: RawAgileBoard[] }>({
          path: "/rest/agile/1.0/board?maxResults=30",
        });
        return res.values.map((b) => ({
          id: b.id,
          name: b.name,
          type: b.type === "scrum" ? "scrum" : b.type === "kanban" ? "kanban" : "simple",
        }));
      },
      signal,
    );
  }

  async getBoardData(boardId?: number, signal?: AbortSignal): Promise<JiraBoardData> {
    const boards = await this.listBoards(signal);
    const board = (boardId !== undefined ? boards.find((b) => b.id === boardId) : boards[0]) ?? boards[0];
    if (!board) {
      throw new Error("No Jira Agile boards found for your account.");
    }

    return this.cache.getOrLoad(
      `jira:board:${board.id}`,
      BOARD_TTL_MS,
      async () => {
        const [config, statuses] = await Promise.all([
          this.http.requestJson<RawAgileBoardConfig>({
            path: `/rest/agile/1.0/board/${board.id}/configuration`,
          }),
          this.http.requestJson<RawJiraStatus[]>({
            path: "/rest/api/2/status",
          }),
        ]);

        const statusById = new Map(statuses.map((s) => [s.id, s]));
        const columns: JiraBoardColumn[] = (config.columnConfig?.columns ?? []).map((col) => {
          const mappedStatuses = (col.statuses ?? [])
            .map((s) => statusById.get(s.id))
            .filter((s): s is RawJiraStatus => Boolean(s));
          const firstCat = mappedStatuses[0]?.statusCategory?.key;
          return {
            name: col.name,
            statuses: mappedStatuses.map((s) => s.name),
            category: mapStatusCategory(firstCat),
          };
        });

        let sprintName: string | undefined;
        let issuesPath = `/rest/agile/1.0/board/${board.id}/issue?maxResults=80`;

        if (board.type === "scrum") {
          try {
            const sprints = await this.http.requestJson<{ values: RawAgileSprint[] }>({
              path: `/rest/agile/1.0/board/${board.id}/sprint?state=active`,
            });
            const activeSprint = sprints.values[0];
            if (activeSprint) {
              sprintName = activeSprint.name;
              issuesPath = `/rest/agile/1.0/board/${board.id}/sprint/${activeSprint.id}/issue?maxResults=80`;
            }
          } catch {
            // Fallback to board issues if sprint endpoint is unavailable
          }
        }

        const issuesRes = await this.http.requestJson<RawJiraSearchResponse>({
          path: issuesPath,
        });

        return {
          board,
          sprintName,
          columns,
          issues: issuesRes.issues.map((raw) => mapJiraIssue(raw, this.baseUrl)),
        };
      },
      signal,
    );
  }

  async listProjects(signal?: AbortSignal): Promise<JiraProjectSummary[]> {
    return this.cache.getOrLoad(
      "jira:projects",
      ISSUE_TTL_MS,
      async () => {
        const res = await this.http.requestJson<Array<{ key: string; name: string }>>({
          path: "/rest/api/2/project",
        });
        return res.map((p) => ({ key: p.key, name: p.name }));
      },
      signal,
    );
  }

  async getCreateIssueTypes(
    projectKey: string,
    signal?: AbortSignal,
  ): Promise<JiraIssueTypeMeta[]> {
    const key = projectKey.toUpperCase();
    return this.cache.getOrLoad(
      `jira:issuetypes:${key}`,
      ISSUE_TTL_MS,
      async () => {
        try {
          // Jira Server 8.4+ / Data Center endpoint
          const res = await this.http.requestJson<{
            values: Array<{ id: string; name: string; subtask?: boolean }>;
          }>({
            path: `/rest/api/2/issue/createmeta/${encodeURIComponent(key)}/issuetypes`,
          });
          return res.values.map((t) => ({
            id: t.id,
            name: t.name,
            subtask: Boolean(t.subtask),
          }));
        } catch {
          // Fallback for older Jira Server versions
          const project = await this.http.requestJson<{
            issueTypes?: Array<{ id: string; name: string; subtask?: boolean }>;
          }>({
            path: `/rest/api/2/project/${encodeURIComponent(key)}`,
          });
          return (project.issueTypes ?? []).map((t) => ({
            id: t.id,
            name: t.name,
            subtask: Boolean(t.subtask),
          }));
        }
      },
      signal,
    );
  }

  async getCreateFields(
    projectKey: string,
    issueTypeId: string,
    signal?: AbortSignal,
  ): Promise<JiraCreateFieldMeta[]> {
    const key = projectKey.toUpperCase();
    return this.cache.getOrLoad(
      `jira:createfields:${key}:${issueTypeId}`,
      ISSUE_TTL_MS,
      async () => {
        interface RawCreateField {
          fieldId?: string;
          key?: string;
          name: string;
          required?: boolean;
          schema?: { type?: string; custom?: string; items?: string };
          allowedValues?: Array<{ name?: string; value?: string }>;
        }

        const CORE_FIELDS = new Set([
          "project",
          "issuetype",
          "summary",
          "description",
          "priority",
          "parent",
          "reporter",
          "attachment",
          "issuelinks",
        ]);

        try {
          const res = await this.http.requestJson<{ values: RawCreateField[] }>({
            path: `/rest/api/2/issue/createmeta/${encodeURIComponent(key)}/issuetypes/${encodeURIComponent(issueTypeId)}?maxResults=100`,
          });

          return res.values
            .map((f): JiraCreateFieldMeta | undefined => {
              const fieldKey = f.fieldId ?? f.key;
              if (!fieldKey || CORE_FIELDS.has(fieldKey)) {
                return undefined;
              }
              const custom = f.schema?.custom ?? "";
              if (custom === EPIC_LINK_CUSTOM_SCHEMA) {
                // Handled by CreateIssue's dedicated Epic Link picker
                this.epicLinkFieldKey = fieldKey;
                return undefined;
              }

              const allowedValues = f.allowedValues
                ?.map((v) => v.value ?? v.name)
                .filter((v): v is string => Boolean(v));

              const schemaType = f.schema?.type ?? "string";
              const schemaItems = f.schema?.items;
              let inputType: JiraFieldInputType = "text";

              if (allowedValues && allowedValues.length > 0) {
                inputType = schemaType === "array" ? "multiselect" : "select";
              } else if (schemaType === "number") {
                inputType = "number";
              } else if (schemaType === "date" || schemaType === "datetime") {
                inputType = "date";
              } else if (
                custom.includes("textarea") ||
                f.name.toLowerCase().includes("criteria") ||
                f.name.toLowerCase().includes("steps") ||
                f.name.toLowerCase().includes("notes")
              ) {
                inputType = "textarea";
              } else if (schemaType !== "string" && schemaType !== "array") {
                inputType = "unsupported";
              }

              return {
                key: fieldKey,
                name: f.name,
                required: Boolean(f.required),
                inputType,
                allowedValues,
                schemaType,
                schemaItems,
              };
            })
            .filter((f): f is JiraCreateFieldMeta => f !== undefined);
        } catch {
          return [];
        }
      },
      signal,
    );
  }

  private async resolveEpicLinkFieldKey(signal?: AbortSignal): Promise<string | undefined> {
    if (this.epicLinkFieldKey !== undefined) {
      return this.epicLinkFieldKey ?? undefined;
    }
    try {
      const allFields = await this.http.requestJson<
        Array<{ id?: string; key?: string; schema?: { custom?: string } }>
      >({
        path: "/rest/api/2/field",
        signal,
      });
      const match = allFields.find((f) => f.schema?.custom === EPIC_LINK_CUSTOM_SCHEMA);
      this.epicLinkFieldKey = match?.id ?? match?.key ?? null;
      return this.epicLinkFieldKey ?? undefined;
    } catch {
      return undefined;
    }
  }

  async createIssue(input: CreateJiraIssueInput, signal?: AbortSignal): Promise<JiraIssue> {
    const fields: Record<string, unknown> = {
      project: { key: input.projectKey },
      issuetype: { name: input.issueTypeName },
      summary: input.summary,
      description: input.description,
    };
    if (input.priority) {
      fields.priority = { name: input.priority };
    }
    if (input.parentKey) {
      fields.parent = { key: input.parentKey };
    }
    if (input.epicKey) {
      const epicFieldKey = await this.resolveEpicLinkFieldKey(signal);
      if (epicFieldKey) {
        fields[epicFieldKey] = input.epicKey;
      }
    }
    if (input.customFields) {
      for (const [fieldKey, val] of Object.entries(input.customFields)) {
        if (val !== undefined && val !== "") {
          fields[fieldKey] = val;
        }
      }
    }

    const created = await this.http.requestJson<{ key: string }>({
      method: "POST",
      path: "/rest/api/2/issue",
      body: { fields },
      signal,
    });
    this.invalidateCache();
    const fetched = await this.getIssue(created.key, signal);
    if (!fetched) {
      throw new Error(`Issue ${created.key} was created but could not be reloaded.`);
    }
    return fetched;
  }

  invalidateCache(): void {
    this.cache.clear();
  }

  dispose(): void {
    this.cache.clear();
    this.http.dispose();
  }
}
