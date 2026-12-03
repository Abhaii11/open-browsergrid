import type { HarLog, HarRecorderLike } from './types.js';

interface PendingEntry {
  requestId: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  postData?: string;
  startedDateTime: string;
  startTimestampSec: number;
  responseStatus?: number;
  responseStatusText?: string;
  responseHeaders?: Record<string, string>;
  mimeType?: string;
  encodedDataLength?: number;
  endTimestampSec?: number;
  failed?: boolean;
}

function toHarHeaders(headers?: Record<string, unknown>): Array<{ name: string; value: string }> {
  if (!headers) return [];
  return Object.entries(headers).map(([name, value]) => ({
    name,
    value: typeof value === 'string' ? value : String(value ?? ''),
  }));
}

/**
 * Lightweight per-session HAR 1.2 recorder driven by CDP `Network.*` events.
 * Uses a bounded entry map so long-lived sessions do not grow memory unboundedly.
 */
export class HarRecorder implements HarRecorderLike {
  private entries = new Map<string, PendingEntry>();
  private order: string[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  public entryCount(): number {
    return this.entries.size;
  }

  public handleCdpEvent(method: string, params: Record<string, unknown>): void {
    const requestId = typeof params.requestId === 'string' ? params.requestId : undefined;
    if (!requestId) return;

    if (method === 'Network.requestWillBeSent') {
      const request = params.request as
        | { url?: string; method?: string; headers?: Record<string, string>; postData?: string }
        | undefined;
      if (!request?.url) return;

      if (!this.entries.has(requestId) && this.order.length >= this.maxEntries) {
        const oldest = this.order.shift();
        if (oldest) this.entries.delete(oldest);
      }

      const wallTime = typeof params.wallTime === 'number' ? params.wallTime : Date.now() / 1000;
      const timestamp = typeof params.timestamp === 'number' ? params.timestamp : Date.now() / 1000;

      this.entries.set(requestId, {
        requestId,
        url: request.url,
        method: request.method || 'GET',
        headers: request.headers ?? {},
        postData: request.postData,
        startedDateTime: new Date(wallTime * 1000).toISOString(),
        startTimestampSec: timestamp,
      });
      this.order.push(requestId);
      return;
    }

    const entry = this.entries.get(requestId);
    if (!entry) return;

    if (method === 'Network.responseReceived') {
      const response = params.response as
        | {
            status?: number;
            statusText?: string;
            headers?: Record<string, string>;
            mimeType?: string;
          }
        | undefined;
      if (response) {
        entry.responseStatus = response.status ?? 0;
        entry.responseStatusText = response.statusText ?? '';
        entry.responseHeaders = response.headers ?? {};
        entry.mimeType = response.mimeType ?? 'application/octet-stream';
      }
      return;
    }

    if (method === 'Network.loadingFinished') {
      entry.endTimestampSec =
        typeof params.timestamp === 'number' ? params.timestamp : entry.startTimestampSec;
      entry.encodedDataLength =
        typeof params.encodedDataLength === 'number' ? params.encodedDataLength : 0;
      return;
    }

    if (method === 'Network.loadingFailed') {
      entry.endTimestampSec =
        typeof params.timestamp === 'number' ? params.timestamp : entry.startTimestampSec;
      entry.failed = true;
    }
  }

  public toHar(): HarLog {
    const harEntries: Array<Record<string, unknown>> = [];

    for (const id of this.order) {
      const entry = this.entries.get(id);
      if (!entry) continue;

      const durationMs =
        entry.endTimestampSec !== undefined
          ? Math.max(0, Math.round((entry.endTimestampSec - entry.startTimestampSec) * 1000))
          : 0;

      harEntries.push({
        startedDateTime: entry.startedDateTime,
        time: durationMs,
        request: {
          method: entry.method,
          url: entry.url,
          httpVersion: 'HTTP/1.1',
          headers: toHarHeaders(entry.headers),
          queryString: [],
          cookies: [],
          headersSize: -1,
          bodySize: entry.postData ? Buffer.byteLength(entry.postData) : 0,
          ...(entry.postData
            ? { postData: { mimeType: 'application/json', text: entry.postData } }
            : {}),
        },
        response: {
          status: entry.responseStatus ?? 0,
          statusText: entry.responseStatusText ?? (entry.failed ? 'Failed' : ''),
          httpVersion: 'HTTP/1.1',
          headers: toHarHeaders(entry.responseHeaders),
          cookies: [],
          content: {
            size: entry.encodedDataLength ?? 0,
            mimeType: entry.mimeType ?? 'application/octet-stream',
          },
          redirectURL: '',
          headersSize: -1,
          bodySize: entry.encodedDataLength ?? -1,
        },
        cache: {},
        timings: {
          send: 0,
          wait: durationMs,
          receive: 0,
        },
      });
    }

    return {
      log: {
        version: '1.2',
        creator: { name: 'OpenBrowserGrid', version: '0.2.1' },
        entries: harEntries,
      },
    };
  }
}
