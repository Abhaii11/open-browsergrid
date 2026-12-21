import * as readline from 'node:readline';

export interface McpServerOptions {
  baseUrl: string;
  apiKey?: string;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
}

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: 'browser_scrape',
    description:
      'One-shot navigate to a URL and return a token-efficient accessibility tree (a11y), plain text, HTML, or PNG screenshot.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Target http:// or https:// URL' },
        format: {
          type: 'string',
          enum: ['a11y', 'text', 'html', 'screenshot'],
          description: 'Output format (default: a11y)',
        },
        waitMs: { type: 'number', description: 'Wait time in ms after navigation (0-10000)' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_session_create',
    description: 'Create a persistent or named browser session on OpenBrowserGrid.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional named session ID' },
        profileId: { type: 'string', description: 'Optional persistent profile ID' },
        preset: {
          type: 'string',
          enum: ['auto', 'macos', 'windows', 'linux'],
          description: 'Stealth OS fingerprint preset',
        },
      },
    },
  },
  {
    name: 'browser_session_close',
    description: 'Close and terminate an active browser session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Session ID to close' },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'browser_navigate',
    description: 'Navigate an active session to a URL via CDP Page.navigate.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID' },
        url: { type: 'string', description: 'URL to navigate to' },
      },
      required: ['sessionId', 'url'],
    },
  },
  {
    name: 'browser_a11y',
    description: 'Get a compact, token-efficient accessibility tree of the active page.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID' },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'browser_screenshot',
    description: 'Capture a PNG screenshot of an active browser session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID' },
      },
      required: ['sessionId'],
    },
  },
  {
    name: 'browser_execute',
    description: 'Execute an arbitrary Chrome DevTools Protocol (CDP) command.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Active session ID' },
        method: { type: 'string', description: 'CDP method (e.g. Runtime.evaluate)' },
        params: { type: 'object', description: 'CDP method parameters' },
      },
      required: ['sessionId', 'method'],
    },
  },
];

export class McpBridge {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;

  constructor(baseUrl: string, apiKey?: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.headers = { 'Content-Type': 'application/json' };
    if (apiKey) {
      this.headers['Authorization'] = `Bearer ${apiKey}`;
    }
  }

  private async apiJson(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: this.headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    return text ? (JSON.parse(text) as unknown) : {};
  }

  private async apiBinary(path: string): Promise<Buffer> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: this.headers,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  public async callTool(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<{ content: Array<Record<string, unknown>>; isError?: boolean }> {
    try {
      if (name === 'browser_scrape') {
        const result = await this.apiJson('POST', '/api/scrape', {
          url: args.url,
          format: args.format ?? 'a11y',
          ...(typeof args.waitMs === 'number' ? { waitMs: args.waitMs } : {}),
        });
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
      }

      if (name === 'browser_session_create') {
        const payload: Record<string, unknown> = {};
        if (typeof args.id === 'string') payload.id = args.id;
        if (typeof args.profileId === 'string') payload.profileId = args.profileId;
        if (typeof args.preset === 'string') payload.stealth = { preset: args.preset };
        const session = await this.apiJson('POST', '/api/sessions', payload);
        return { content: [{ type: 'text', text: JSON.stringify(session, null, 2) }] };
      }

      if (name === 'browser_session_close') {
        const res = await this.apiJson(
          'DELETE',
          `/api/sessions/${encodeURIComponent(String(args.sessionId || ''))}`
        );
        return { content: [{ type: 'text', text: JSON.stringify(res) }] };
      }

      if (name === 'browser_navigate') {
        const res = await this.apiJson(
          'POST',
          `/api/sessions/${encodeURIComponent(String(args.sessionId || ''))}/execute`,
          { method: 'Page.navigate', params: { url: String(args.url || '') } }
        );
        return { content: [{ type: 'text', text: JSON.stringify(res) }] };
      }

      if (name === 'browser_a11y') {
        const res = await this.apiJson(
          'GET',
          `/api/sessions/${encodeURIComponent(String(args.sessionId || ''))}/a11y`
        );
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      if (name === 'browser_screenshot') {
        const buf = await this.apiBinary(
          `/api/sessions/${encodeURIComponent(String(args.sessionId || ''))}/screenshot`
        );
        return {
          content: [{ type: 'image', data: buf.toString('base64'), mimeType: 'image/png' }],
        };
      }

      if (name === 'browser_execute') {
        const res = await this.apiJson(
          'POST',
          `/api/sessions/${encodeURIComponent(String(args.sessionId || ''))}/execute`,
          { method: args.method, params: args.params ?? {} }
        );
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }

      return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
    } catch (err) {
      return {
        content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }],
        isError: true,
      };
    }
  }

  public async handleRequest(req: JsonRpcRequest): Promise<Record<string, unknown> | null> {
    if (req.method === 'notifications/initialized' || req.id === undefined) {
      return null;
    }

    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'open-browsergrid', version: '0.3.0' },
        },
      };
    }

    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id: req.id, result: {} };
    }

    if (req.method === 'tools/list') {
      return { jsonrpc: '2.0', id: req.id, result: { tools: MCP_TOOLS } };
    }

    if (req.method === 'tools/call') {
      const name = String(req.params?.name || '');
      const args = (req.params?.arguments as Record<string, unknown> | undefined) ?? {};
      const result = await this.callTool(name, args);
      return { jsonrpc: '2.0', id: req.id, result };
    }

    return {
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }
}

/**
 * Starts the OpenBrowserGrid stdio MCP server over newline-delimited JSON-RPC 2.0.
 */
export function startMcpStdioServer(options: McpServerOptions): { close: () => void } {
  const bridge = new McpBridge(options.baseUrl, options.apiKey);
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const rl = readline.createInterface({ input, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const resp = await bridge.handleRequest(req);
      if (resp) {
        output.write(JSON.stringify(resp) + '\n');
      }
    } catch {
      output.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        }) + '\n'
      );
    }
  });

  return {
    close: () => rl.close(),
  };
}
