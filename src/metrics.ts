import type { BrowserSession, GridStats } from './types.js';

const DURATION_BUCKETS_SEC = [1, 5, 15, 30, 60, 120, 300, 600];

/**
 * Lightweight Prometheus text exposition (v0.0.4) metrics collector.
 */
export class MetricsRegistry {
  private sessionsCreatedTotal = 0;
  private sessionsClosedTotal = new Map<string, number>();
  private durationBucketCounts = new Array<number>(DURATION_BUCKETS_SEC.length).fill(0);
  private durationSumSec = 0;
  private durationCount = 0;

  public recordSessionCreated(): void {
    this.sessionsCreatedTotal++;
  }

  public recordSessionClosed(reason: string, durationMs: number): void {
    this.sessionsClosedTotal.set(reason, (this.sessionsClosedTotal.get(reason) ?? 0) + 1);
    const sec = Math.max(0, durationMs / 1000);
    this.durationSumSec += sec;
    this.durationCount++;
    for (let i = 0; i < DURATION_BUCKETS_SEC.length; i++) {
      if (sec <= DURATION_BUCKETS_SEC[i]) {
        this.durationBucketCounts[i]++;
      }
    }
  }

  public renderPrometheus(stats: GridStats, sessions: BrowserSession[]): string {
    const lines: string[] = [];

    lines.push('# HELP browsergrid_active_sessions Number of currently active browser sessions');
    lines.push('# TYPE browsergrid_active_sessions gauge');
    lines.push(`browsergrid_active_sessions ${stats.activeSessions}`);

    lines.push('# HELP browsergrid_launching_sessions Number of sessions currently launching');
    lines.push('# TYPE browsergrid_launching_sessions gauge');
    lines.push(`browsergrid_launching_sessions ${stats.launchingSessions}`);

    lines.push('# HELP browsergrid_queued_requests Number of requests waiting for a browser slot');
    lines.push('# TYPE browsergrid_queued_requests gauge');
    lines.push(`browsergrid_queued_requests ${stats.queuedRequests}`);

    lines.push('# HELP browsergrid_max_sessions Configured maximum concurrent browser sessions');
    lines.push('# TYPE browsergrid_max_sessions gauge');
    lines.push(`browsergrid_max_sessions ${stats.maxSessions}`);

    lines.push('# HELP browsergrid_sessions_created_total Total browser sessions created');
    lines.push('# TYPE browsergrid_sessions_created_total counter');
    lines.push(`browsergrid_sessions_created_total ${this.sessionsCreatedTotal}`);

    lines.push('# HELP browsergrid_sessions_closed_total Total browser sessions closed by reason');
    lines.push('# TYPE browsergrid_sessions_closed_total counter');
    if (this.sessionsClosedTotal.size === 0) {
      lines.push('browsergrid_sessions_closed_total{reason="normal"} 0');
    } else {
      for (const [reason, count] of this.sessionsClosedTotal.entries()) {
        const safeReason = reason.replace(/"/g, '\\"');
        lines.push(`browsergrid_sessions_closed_total{reason="${safeReason}"} ${count}`);
      }
    }

    lines.push('# HELP browsergrid_session_duration_seconds Browser session lifetime in seconds');
    lines.push('# TYPE browsergrid_session_duration_seconds histogram');
    for (let i = 0; i < DURATION_BUCKETS_SEC.length; i++) {
      lines.push(
        `browsergrid_session_duration_seconds_bucket{le="${DURATION_BUCKETS_SEC[i]}"} ${this.durationBucketCounts[i]}`
      );
    }
    lines.push(`browsergrid_session_duration_seconds_bucket{le="+Inf"} ${this.durationCount}`);
    lines.push(`browsergrid_session_duration_seconds_sum ${this.durationSumSec.toFixed(3)}`);
    lines.push(`browsergrid_session_duration_seconds_count ${this.durationCount}`);

    let totalMessages = 0;
    for (const s of sessions) {
      totalMessages += s.metrics.messagesProxied;
    }
    lines.push('# HELP browsergrid_cdp_messages_total Active session CDP messages proxied');
    lines.push('# TYPE browsergrid_cdp_messages_total counter');
    lines.push(`browsergrid_cdp_messages_total ${totalMessages}`);

    const withMemory = sessions.filter((s) => typeof s.memoryMb === 'number');
    if (withMemory.length > 0) {
      lines.push('# HELP browsergrid_session_memory_mb Resident memory (RSS) in MB per session');
      lines.push('# TYPE browsergrid_session_memory_mb gauge');
      for (const s of withMemory) {
        lines.push(`browsergrid_session_memory_mb{session_id="${s.id}"} ${s.memoryMb}`);
      }
    }

    lines.push('# HELP browsergrid_process_uptime_seconds Process uptime in seconds');
    lines.push('# TYPE browsergrid_process_uptime_seconds gauge');
    lines.push(`browsergrid_process_uptime_seconds ${process.uptime().toFixed(2)}`);

    return lines.join('\n') + '\n';
  }
}
