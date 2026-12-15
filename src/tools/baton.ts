/**
 * The Batonworks Child Protocol v1 (batonworks docs/child-protocol.md): the three tools only the Hub calls.
 * `baton_describe` returns the manifest (what each tool means), `baton_health` the settings and connection report,
 * `baton_fetch` the next page of a cut result. These tools return no log data; when a tool is added, renamed or
 * changes kind, update TOOLS in the same change (batonworks checks it with scripts/check_child.py).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { logAccountSource, openObserveAccountFor } from '../config.js';
import { openObserveProvider } from '../providers/index.js';
import { READ_LOCAL, READ_REMOTE, errorKind, structured } from './common.js';

/** What each domain tool means to the Hub: kind, capability, entities, scope, evidence and writes. */
export const TOOLS: Record<string, Record<string, unknown>> = {
    "list_log_providers": {
      "kind": "list",
      "capability": "logs.list_providers"
    },
    "query_logs": {
      "kind": "search",
      "capability": "logs.query",
      "entities": {
        "env": "env"
      },
      "evidence": [
        "log"
      ]
    },
    "list_openobserve_organizations": {
      "kind": "list",
      "capability": "logs.list_organizations",
      "probe": true,
      "entities": {
        "env": "env"
      }
    },
    "list_openobserve_streams": {
      "kind": "list",
      "capability": "logs.list_streams",
      "entities": {
        "env": "env",
        "organization": "organization"
      }
    },
    "list_openobserve_stream_schema": {
      "kind": "list",
      "capability": "logs.list_stream_schema",
      "entities": {
        "env": "env",
        "organization": "organization",
        "stream": "stream"
      }
    },
    "list_openobserve_services": {
      "kind": "list",
      "capability": "logs.list_services",
      "entities": {
        "env": "env",
        "organization": "organization",
        "stream": "stream"
      },
      "scope": {
        "bind": [
          "env",
          "organization",
          "stream"
        ],
        "window": {
          "from": "from",
          "to": "to"
        }
      }
    },
    "get_openobserve_service_logs": {
      "kind": "search",
      "capability": "logs.service_logs",
      "evidence": [
        "log"
      ],
      "entities": {
        "env": "env",
        "organization": "organization",
        "stream": "stream",
        "service": "service",
        "from": "from",
        "to": "to"
      },
      "scope": {
        "bind": [
          "env",
          "organization",
          "stream",
          "service"
        ],
        "window": {
          "from": "from",
          "to": "to"
        },
        "limit": "limit",
        "enum": {
          "level": [
            "Error",
            "Warning"
          ]
        }
      }
    },
    "search_openobserve_logs": {
      "kind": "search",
      "capability": "logs.search",
      "evidence": [
        "log"
      ],
      "entities": {
        "env": "env",
        "organization": "organization",
        "stream": "stream"
      }
    },
    "find_openobserve_logs_by_rcid": {
      "kind": "search",
      "capability": "logs.find_by_rcid",
      "evidence": [
        "log"
      ],
      "entities": {
        "env": "env",
        "organization": "organization",
        "stream": "stream",
        "rcid": "rcid",
        "field": "field",
        "from": "from",
        "to": "to"
      },
      "scope": {
        "bind": [
          "env",
          "organization",
          "stream",
          "rcid",
          "field"
        ],
        "window": {
          "from": "from",
          "to": "to"
        },
        "limit": "limit"
      }
    },
    "export_openobserve_logs": {
      "kind": "write",
      "capability": "logs.export",
      "writes": "local_files",
      "entities": {
        "env": "env"
      }
    },
    "list_ai_context_snapshots": {
      "kind": "list",
      "capability": "logs.list_snapshots",
      "entities": {
        "env": "env"
      },
      "scope": {
        "bind": [
          "env"
        ]
      }
    },
    "read_ai_context": {
      "kind": "read",
      "capability": "logs.read_snapshot",
      "evidence": [
        "snapshot"
      ],
      "entities": {
        "snapshot": "snapshot"
      },
      "scope": {
        "nonempty": [
          "snapshot",
          "file"
        ]
      }
    }
  };

export function manifest(prefix = ''): Record<string, unknown> {
  const tools = Object.fromEntries(Object.entries(TOOLS).map(([name, meaning]) => [`${prefix}${name}`, meaning]));
  return { schema: 'batonworks.describe/v1', protocol: '1.0', domain: 'logs', tools };
}

/** Upstream reach of the required log account: OpenObserve dev when it is set; Seq has no cheap probe. */
async function upstream(): Promise<'ok' | 'unreachable' | 'no_access' | 'skipped'> {
  const dev = openObserveAccountFor('dev');
  if (!dev.url || !dev.email || !dev.token) return 'skipped';
  try {
    await openObserveProvider.listOrganizations(undefined, dev);
    return 'ok';
  } catch (err) {
    return errorKind((err as Error).message) === 'no_access' ? 'no_access' : 'unreachable';
  }
}

export async function health(check: 'config' | 'connection'): Promise<Record<string, unknown>> {
  const source = logAccountSource();
  const reach = check === 'connection' && source !== 'unset' ? await upstream() : 'skipped';
  const status = source === 'unset' ? 'not_configured' : reach === 'ok' || reach === 'skipped' ? 'ok' : 'unreachable';
  return { schema: 'batonworks.health/v1', status, groups: { log_account: source }, upstream: reach };
}

export function registerBatonTools(server: McpServer, prefix: string): void {
  server.registerTool(`${prefix}baton_describe`, {
    title: 'Describe for batonworks',
    description: 'For batonworks only: the manifest that says what each tool of this server means (batonworks.describe/v1).',
    inputSchema: {},
    annotations: { ...READ_LOCAL, idempotentHint: true },
  }, async () => structured(manifest(prefix)));

  server.registerTool(`${prefix}baton_health`, {
    title: 'Health for batonworks',
    description: 'For batonworks only: where the required log account comes from (env, hub, local, unset) and, with check=connection, whether OpenObserve answers. Names only, never values.',
    inputSchema: { check: z.enum(['config', 'connection']).describe("config: setting sources only, no network call; connection: also whether OpenObserve answers.") },
    annotations: READ_REMOTE,
  }, async ({ check }) => structured(await health(check)));

  server.registerTool(`${prefix}baton_fetch`, {
    title: 'Fetch a page for batonworks',
    description: 'For batonworks only: the next page of a cut result. This server keeps no result pages, so every ref is not_found.',
    inputSchema: {
      ref: z.string().min(1).describe('The page.ref of a cut result.'),
      cursor: z.string().optional().describe('The page.next_cursor of that result.'),
    },
    annotations: { ...READ_LOCAL, idempotentHint: true },
  }, async ({ ref }) => ({
    ...structured({ schema: 'batonworks.result/v1', status: 'error', error: { kind: 'not_found', message: `No result page '${ref.slice(0, 64)}'` } }),
    isError: true,
  }));
}
