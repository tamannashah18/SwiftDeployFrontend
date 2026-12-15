import React from 'react';
import { Badge } from 'react-bootstrap';

export const formatDuration = (seconds) => {
  if (seconds === null || seconds === undefined) return 'Ongoing';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
};

export const HttpStatusBadge = ({ statusCode, status }) => {
  if (status === 'Paused') {
    return <Badge bg="secondary">Paused</Badge>;
  }
  if (!statusCode && status === 'Pending') {
    return <Badge bg="warning" text="dark">Pending</Badge>;
  }
  if (!statusCode || statusCode === 0) {
    return <Badge bg="danger">Timeout / Unreachable</Badge>;
  }
  if (statusCode >= 200 && statusCode < 300) {
    return <Badge bg="success">HTTP {statusCode}</Badge>;
  }
  if (statusCode >= 300 && statusCode < 400) {
    return <Badge bg="info">HTTP {statusCode}</Badge>;
  }
  if (statusCode >= 400 && statusCode < 500) {
    return <Badge bg="warning" text="dark">HTTP {statusCode}</Badge>;
  }
  return <Badge bg="danger">HTTP {statusCode}</Badge>;
};

export const UptimeHeartbeatStrip = ({ checks = [], maxBars = 24 }) => {
  const padded = checks.slice(-maxBars);
  if (padded.length === 0) {
    return <span style={{ color: '#b8a3d9', fontSize: '0.8rem' }}>No checks recorded yet</span>;
  }

  return (
    <div className="sd-heartbeat-strip" title="Recent health checks (left = older, right = latest)">
      {padded.map((c, idx) => {
        const timeStr = c.checkedAt ? new Date(c.checkedAt).toLocaleTimeString() : '';
        const title = `${timeStr} | ${c.isUp ? 'UP' : 'DOWN'} | HTTP ${c.statusCode || 'ERR'} | ${c.responseTimeMs}ms${c.errorMessage ? ` | ${c.errorMessage}` : ''}`;
        return (
          <div
            key={c.id || idx}
            className={`sd-heartbeat-bar ${c.isUp ? 'up' : 'down'}`}
            title={title}
          />
        );
      })}
    </div>
  );
};

export const ResponseTimeChart = ({ checks = [], height = 180 }) => {
  if (!checks || checks.length === 0) {
    return (
      <div className="sd-chart-empty" style={{ height }}>
        No response time telemetry yet. Click <strong>Check Now</strong> to record the first sample.
      </div>
    );
  }

  const width = 640;
  const padLeft = 46;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 26;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const times = checks.map((c) => c.responseTimeMs || 0);
  const maxMs = Math.max(...times, 100);
  const minMs = 0;

  const points = checks.map((c, idx) => {
    const x = checks.length === 1
      ? padLeft + innerW / 2
      : padLeft + (idx / (checks.length - 1)) * innerW;
    const ratio = (c.responseTimeMs - minMs) / (maxMs - minMs || 1);
    const y = padTop + innerH - ratio * innerH;
    return { x, y, check: c };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = points.length > 1
    ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padTop + innerH).toFixed(1)} Z`
    : '';

  const yTicks = [0, Math.round(maxMs / 2), maxMs];

  return (
    <div className="sd-chart-wrapper">
      <svg viewBox={`0 0 ${width} ${height}`} className="sd-latency-svg" preserveAspectRatio="none">
        <defs>
          <linearGradient id="sdLatencyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines + Y labels */}
        {yTicks.map((val, i) => {
          const y = padTop + innerH - (val / (maxMs || 1)) * innerH;
          return (
            <g key={i}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="rgba(184, 163, 217, 0.15)"
                strokeDasharray="4 4"
              />
              <text
                x={padLeft - 8}
                y={y + 4}
                textAnchor="end"
                fill="#b8a3d9"
                fontSize="10"
              >
                {val}ms
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#sdLatencyGrad)" />}
        {points.length > 1 && (
          <path d={linePath} fill="none" stroke="#a78bfa" strokeWidth="2.2" strokeLinejoin="round" />
        )}

        {points.map((p, idx) => {
          const timeLabel = p.check.checkedAt ? new Date(p.check.checkedAt).toLocaleTimeString() : '';
          return (
            <circle
              key={p.check.id || idx}
              cx={p.x}
              cy={p.y}
              r={checks.length > 60 ? 2.5 : 4}
              fill={p.check.isUp ? '#10b981' : '#ef4444'}
              stroke="#1a0033"
              strokeWidth="1.2"
            >
              <title>{`${timeLabel} — ${p.check.isUp ? 'UP' : 'DOWN'} (HTTP ${p.check.statusCode || 'ERR'}) — ${p.check.responseTimeMs} ms`}</title>
            </circle>
          );
        })}

        {/* First & last timestamp labels */}
        {checks.length > 0 && (
          <>
            <text x={padLeft} y={height - 6} fill="#b8a3d9" fontSize="10" textAnchor="start">
              {new Date(checks[0].checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </text>
            <text x={width - padRight} y={height - 6} fill="#b8a3d9" fontSize="10" textAnchor="end">
              {new Date(checks[checks.length - 1].checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </text>
          </>
        )}
      </svg>
    </div>
  );
};
