import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Spinner, Table } from 'react-bootstrap';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  ExternalLink,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  canRemoveDockerContainer,
  canRestartDockerContainer,
  canStartDockerContainer,
  canStopDockerContainer,
  formatContainerHostBinding,
  getDockerContainer,
  getDockerContainerLogs,
  getDockerContainerStats,
  getPublicContainerUrl,
  isDockerContainerActive,
  listDockerContainers,
  normalizeDockerApiError,
  removeDockerContainer,
  restartDockerContainer,
  startDockerContainer,
  stopDockerContainer,
} from '../../api/docker';
import {
  useDockerContainerSubscription,
  useDockerRealtime,
} from '../../Contexts/DockerRealtimeContext';
import '../../css/Docker.css';

const CONTAINER_STATUS_OPTIONS = [
  '',
  'Creating',
  'Created',
  'Starting',
  'Running',
  'Stopping',
  'Stopped',
  'Restarting',
  'Failed',
  'Removing',
  'Removed',
];

const TRANSIENT_CONTAINER_STATUSES = new Set([
  'Creating',
  'Starting',
  'Stopping',
  'Restarting',
  'Removing',
]);

const DEFAULT_POLL_INTERVAL_MS = 5000;
const MAX_LIMIT = 100;
const SERVER_RESTART_SEQ_GRACE_MS = 1000;

function normalizeLimit(limit) {
  const num = Number(limit);
  if (!Number.isFinite(num) || num <= 0) return 25;
  return Math.min(MAX_LIMIT, Math.floor(num));
}

function normalizeTail(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 100;
  return Math.max(1, Math.min(500, Math.floor(num)));
}

function formatDateTime(value) {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'N/A';
  return parsed.toLocaleString();
}

function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return 'N/A';
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return 'N/A';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
  return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getStatusBadgeClass(container) {
  if (!container) return 'docker-badge--neutral';
  if (container.cleanupPending) return 'docker-badge--warning';
  switch (container.status) {
    case 'Running':
      return 'docker-badge--success';
    case 'Failed':
      return 'docker-badge--danger';
    case 'Creating':
    case 'Starting':
    case 'Stopping':
    case 'Restarting':
    case 'Removing':
      return 'docker-badge--info';
    case 'Created':
    case 'Stopped':
    case 'Removed':
    default:
      return 'docker-badge--neutral';
  }
}

function getHealthBadgeClass(healthStatus) {
  switch (healthStatus) {
    case 'Healthy':
      return 'docker-badge--success';
    case 'Unhealthy':
      return 'docker-badge--danger';
    case 'Starting':
      return 'docker-badge--warning';
    default:
      return 'docker-badge--neutral';
  }
}

function shouldApplyContainerSequence(seqTrackMap, containerId, eventName, payload) {
  if (!containerId || !payload) return false;

  const seq = typeof payload.sequence === 'number' ? payload.sequence : 0;
  const parsedTs = payload.timestamp ? Date.parse(payload.timestamp) : 0;
  const tsMs = Number.isFinite(parsedTs) ? parsedTs : 0;
  const prev = seqTrackMap.get(containerId);

  if (!prev) {
    seqTrackMap.set(containerId, { lastSeq: seq, lastTsMs: tsMs, lastEvent: eventName });
    return true;
  }

  if (seq > 0 && prev.lastSeq > 0) {
    if (seq < prev.lastSeq) {
      const restarted =
        tsMs > 0 && prev.lastTsMs > 0 && tsMs > prev.lastTsMs + SERVER_RESTART_SEQ_GRACE_MS;
      if (!restarted) {
        return false;
      }
      seqTrackMap.set(containerId, { lastSeq: seq, lastTsMs: tsMs, lastEvent: eventName });
      return true;
    }

    if (seq === prev.lastSeq) {
      if (
        eventName === prev.lastEvent ||
        (tsMs > 0 && prev.lastTsMs > 0 && tsMs <= prev.lastTsMs)
      ) {
        return false;
      }
    }
  }

  seqTrackMap.set(containerId, {
    lastSeq: Math.max(seq, prev.lastSeq),
    lastTsMs: Math.max(tsMs, prev.lastTsMs),
    lastEvent: eventName,
  });
  return true;
}

function applyEventToContainerRecord(existing, payload, eventName) {
  if (!existing || !payload) return existing;

  // Never revert an already-Removed record with stale non-Removed status events.
  if (existing.status === 'Removed' && payload.status !== 'Removed') {
    return existing;
  }

  const nextStatus = payload.isHealthOnly ? existing.status : payload.status || existing.status;
  const isCriticalPending =
    eventName === 'ContainerCritical' &&
    nextStatus !== 'Removed' &&
    (payload.errorCode === 'RECOVERY_OWNERSHIP_AMBIGUITY' ||
      String(payload.errorCode || '').includes('CLEANUP_PENDING'));

  return {
    ...existing,
    status: nextStatus,
    healthStatus: payload.healthStatus || existing.healthStatus,
    publishedHostPort:
      payload.publishedHostPort !== undefined && payload.publishedHostPort !== null
        ? payload.publishedHostPort
        : existing.publishedHostPort,
    exitCode:
      payload.exitCode !== undefined && payload.exitCode !== null
        ? payload.exitCode
        : existing.exitCode,
    errorCode:
      payload.errorCode !== undefined ? payload.errorCode : existing.errorCode,
    errorMessage:
      payload.errorMessage !== undefined ? payload.errorMessage : existing.errorMessage,
    cleanupPending: isCriticalPending ? true : existing.cleanupPending,
  };
}

const DockerContainersPanel = ({
  projectId = null,
  limit = 25,
  initialSelectedContainerId = null,
  refreshTrigger = 0,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  logsPollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  statsPollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}) => {
  const normalizedLimit = useMemo(() => normalizeLimit(limit), [limit]);
  const { containerHubState, onContainerEvent, onReconcile } = useDockerRealtime();

  const [statusFilter, setStatusFilter] = useState('');
  const [containers, setContainers] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [listRefreshing, setListRefreshing] = useState(false);
  const [listError, setListError] = useState(null);

  const [selectedContainerId, setSelectedContainerId] = useState(initialSelectedContainerId || null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');

  const [busyAction, setBusyAction] = useState(null); // { containerId, action }
  const [actionError, setActionError] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState(null);

  // Logs state
  const [logsTail, setLogsTail] = useState(100);
  const [logsTimestamps, setLogsTimestamps] = useState(true);
  const [logsAutoRefresh, setLogsAutoRefresh] = useState(false);
  const [logsData, setLogsData] = useState(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState(null);

  // Stats state
  const [statsAutoRefresh, setStatsAutoRefresh] = useState(false);
  const [statsData, setStatsData] = useState(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState(null);

  const mountedRef = useRef(true);
  const selectedContainerIdRef = useRef(selectedContainerId);
  const logsTailRef = useRef(logsTail);
  const logsTimestampsRef = useRef(logsTimestamps);
  const seqTrackRef = useRef(new Map());
  const inFlightListRef = useRef(false);
  const inFlightLogsRef = useRef(false);
  const inFlightStatsRef = useRef(false);
  const detailFetchSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    selectedContainerIdRef.current = selectedContainerId;
  }, [selectedContainerId]);

  useEffect(() => {
    logsTailRef.current = logsTail;
  }, [logsTail]);

  useEffect(() => {
    logsTimestampsRef.current = logsTimestamps;
  }, [logsTimestamps]);

  const fetchContainersList = useCallback(
    async ({ silent = false } = {}) => {
      if (inFlightListRef.current) return null;
      inFlightListRef.current = true;

      if (!silent && mountedRef.current) {
        setListRefreshing(true);
      }

      try {
        const items = await listDockerContainers({
          projectId: projectId || null,
          status: statusFilter || null,
          limit: normalizedLimit,
        });
        if (!mountedRef.current) return null;

        setContainers(Array.isArray(items) ? items : []);
        setListError(null);
        return items;
      } catch (err) {
        if (!mountedRef.current) return null;
        const normalized = normalizeDockerApiError(err, 'Failed to load Docker containers.');
        setListError(normalized.message);
        return null;
      } finally {
        inFlightListRef.current = false;
        if (mountedRef.current) {
          setListLoading(false);
          setListRefreshing(false);
        }
      }
    },
    [projectId, statusFilter, normalizedLimit]
  );

  const fetchContainerDetail = useCallback(async (containerId, { silent = false } = {}) => {
    if (!containerId) return null;

    const seq = ++detailFetchSeqRef.current;
    if (!silent && mountedRef.current) {
      setDetailLoading(true);
      setDetailError(null);
    }

    try {
      const detail = await getDockerContainer(containerId, { refresh: true });
      if (!mountedRef.current || selectedContainerIdRef.current !== containerId) return null;
      if (seq !== detailFetchSeqRef.current) return null;

      setSelectedDetail(detail);
      setDetailError(detail ? null : 'Container record was not found.');

      if (detail) {
        setContainers((prev) =>
          prev.map((item) => (item.containerId === containerId ? { ...item, ...detail } : item))
        );
      }
      return detail;
    } catch (err) {
      if (!mountedRef.current || selectedContainerIdRef.current !== containerId) return null;
      const normalized = normalizeDockerApiError(err, 'Failed to load container details.');
      setDetailError(normalized.message);
      return null;
    } finally {
      if (mountedRef.current && selectedContainerIdRef.current === containerId) {
        setDetailLoading(false);
      }
    }
  }, []);

  const fetchLogs = useCallback(
    async (containerId, { tailOverride = null, timestampsOverride = null } = {}) => {
      if (!containerId || inFlightLogsRef.current) return;
      inFlightLogsRef.current = true;
      setLogsLoading(true);
      setLogsError(null);

      try {
        const logs = await getDockerContainerLogs(containerId, {
          tail: normalizeTail(tailOverride ?? logsTailRef.current),
          timestamps: timestampsOverride ?? logsTimestampsRef.current,
        });
        if (!mountedRef.current || selectedContainerIdRef.current !== containerId) return;
        setLogsData(logs);
      } catch (err) {
        if (!mountedRef.current || selectedContainerIdRef.current !== containerId) return;
        const normalized = normalizeDockerApiError(err, 'Failed to retrieve container logs.');
        setLogsError(normalized.message);
      } finally {
        inFlightLogsRef.current = false;
        if (mountedRef.current && selectedContainerIdRef.current === containerId) {
          setLogsLoading(false);
        }
      }
    },
    []
  );

  const fetchStats = useCallback(async (containerId) => {
    if (!containerId || inFlightStatsRef.current) return;
    inFlightStatsRef.current = true;
    setStatsLoading(true);
    setStatsError(null);

    try {
      const stats = await getDockerContainerStats(containerId);
      if (!mountedRef.current || selectedContainerIdRef.current !== containerId) return;
      setStatsData(stats);
    } catch (err) {
      if (!mountedRef.current || selectedContainerIdRef.current !== containerId) return;
      const normalized = normalizeDockerApiError(err, 'Failed to retrieve container statistics.');
      setStatsError(normalized.message);
    } finally {
      inFlightStatsRef.current = false;
      if (mountedRef.current && selectedContainerIdRef.current === containerId) {
        setStatsLoading(false);
      }
    }
  }, []);

  // Initial list load and filter changes
  useEffect(() => {
    setListLoading(true);
    fetchContainersList({ silent: true });
  }, [fetchContainersList]);

  // Parent-triggered refresh (e.g., right after deploying a container)
  useEffect(() => {
    if (refreshTrigger > 0) {
      fetchContainersList({ silent: true });
    }
  }, [refreshTrigger, fetchContainersList]);

  // Parent selection sync
  useEffect(() => {
    if (initialSelectedContainerId) {
      setSelectedContainerId(initialSelectedContainerId);
      setDetailTab('overview');
    }
  }, [initialSelectedContainerId]);

  // Hydrate detail when selectedContainerId changes
  useEffect(() => {
    setLogsData(null);
    setLogsError(null);
    setStatsData(null);
    setStatsError(null);
    setLogsAutoRefresh(false);
    setStatsAutoRefresh(false);
    setDetailError(null);

    if (!selectedContainerId) {
      setSelectedDetail(null);
      setDetailLoading(false);
      return;
    }

    setSelectedDetail(null);
    fetchContainerDetail(selectedContainerId, { silent: false });
  }, [selectedContainerId, fetchContainerDetail]);

  // Load initial logs or stats snapshot when switching sub-tabs cleanly
  useEffect(() => {
    if (!selectedContainerId) return;
    if (detailTab === 'logs') {
      fetchLogs(selectedContainerId);
    } else if (detailTab === 'stats') {
      fetchStats(selectedContainerId);
    }
  }, [detailTab, selectedContainerId, fetchLogs, fetchStats]);

  // Bounded auto-refresh for Logs (only while Running & Logs tab & opt-in)
  useEffect(() => {
    if (
      !selectedContainerId ||
      detailTab !== 'logs' ||
      !logsAutoRefresh ||
      selectedDetail?.status !== 'Running'
    ) {
      return undefined;
    }

    const delayMs = Math.max(500, Number(logsPollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
    const intervalId = setInterval(() => {
      fetchLogs(selectedContainerId);
    }, delayMs);

    return () => {
      clearInterval(intervalId);
    };
  }, [
    selectedContainerId,
    detailTab,
    logsAutoRefresh,
    selectedDetail?.status,
    logsPollIntervalMs,
    fetchLogs,
  ]);

  // Bounded auto-refresh for one-shot Stats (only while Running & Stats tab & opt-in)
  useEffect(() => {
    if (
      !selectedContainerId ||
      detailTab !== 'stats' ||
      !statsAutoRefresh ||
      selectedDetail?.status !== 'Running'
    ) {
      return undefined;
    }

    const delayMs = Math.max(500, Number(statsPollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
    const intervalId = setInterval(() => {
      fetchStats(selectedContainerId);
    }, delayMs);

    return () => {
      clearInterval(intervalId);
    };
  }, [
    selectedContainerId,
    detailTab,
    statsAutoRefresh,
    selectedDetail?.status,
    statsPollIntervalMs,
    fetchStats,
  ]);

  // User-scoped container events (ContainerStatusUpdated / ContainerCritical)
  useEffect(() => {
    if (typeof onContainerEvent !== 'function') return undefined;

    const unsubscribe = onContainerEvent(({ eventName, payload }) => {
      const targetId = payload?.containerId;
      if (!targetId || targetId === selectedContainerIdRef.current) {
        return;
      }
      if (!shouldApplyContainerSequence(seqTrackRef.current, targetId, eventName, payload)) {
        return;
      }

      setContainers((prev) =>
        prev.map((item) =>
          item.containerId === targetId
            ? applyEventToContainerRecord(item, payload, eventName)
            : item
        )
      );

      if (eventName === 'ContainerCritical' || payload.status === 'Removed') {
        fetchContainersList({ silent: true });
      }
    });

    return unsubscribe;
  }, [onContainerEvent, fetchContainersList]);

  // Global reconnect reconciliation when no detail panel is open
  useEffect(() => {
    if (typeof onReconcile !== 'function') return undefined;

    const unsubscribe = onReconcile((info) => {
      if (
        info?.hubKind === 'containers' &&
        info?.reason === 'reconnected' &&
        !selectedContainerIdRef.current
      ) {
        fetchContainersList({ silent: true });
      }
    });

    return unsubscribe;
  }, [onReconcile, fetchContainersList]);

  // Selected-container subscription events
  const handleSelectedContainerEvent = useCallback(
    ({ eventName, payload }) => {
      const targetId = payload?.containerId;
      if (!targetId || targetId !== selectedContainerIdRef.current) {
        return;
      }
      if (!shouldApplyContainerSequence(seqTrackRef.current, targetId, eventName, payload)) {
        return;
      }

      setSelectedDetail((prev) => applyEventToContainerRecord(prev, payload, eventName));
      setContainers((prev) =>
        prev.map((item) =>
          item.containerId === targetId
            ? applyEventToContainerRecord(item, payload, eventName)
            : item
        )
      );

      if (eventName === 'ContainerCritical' || payload.status === 'Removed') {
        fetchContainersList({ silent: true });
        fetchContainerDetail(targetId, { silent: true });
      }
    },
    [fetchContainerDetail, fetchContainersList]
  );

  const handleSelectedContainerReconcile = useCallback(
    (info) => {
      const currentId = selectedContainerIdRef.current;
      if (!currentId || info?.reason !== 'reconnected') return;

      fetchContainersList({ silent: true });
      fetchContainerDetail(currentId, { silent: true });
    },
    [fetchContainerDetail, fetchContainersList]
  );

  useDockerContainerSubscription(
    selectedContainerId,
    handleSelectedContainerEvent,
    handleSelectedContainerReconcile
  );

  const hasTransientOrDisconnectedActive = useMemo(() => {
    const allItems = selectedDetail ? [...containers, selectedDetail] : containers;
    const hasTransient = allItems.some(
      (c) => TRANSIENT_CONTAINER_STATUSES.has(c?.status) || c?.cleanupPending === true
    );
    if (hasTransient) return true;

    const hasActive = allItems.some((c) => isDockerContainerActive(c));
    return hasActive && containerHubState !== 'connected';
  }, [containers, selectedDetail, containerHubState]);

  // Bounded polling while transient states exist or SignalR hub is disconnected with active containers
  useEffect(() => {
    if (!hasTransientOrDisconnectedActive) {
      return undefined;
    }

    const delayMs = Math.max(250, Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
    const intervalId = setInterval(() => {
      fetchContainersList({ silent: true });
      if (selectedContainerIdRef.current) {
        fetchContainerDetail(selectedContainerIdRef.current, { silent: true });
      }
    }, delayMs);

    return () => {
      clearInterval(intervalId);
    };
  }, [hasTransientOrDisconnectedActive, pollIntervalMs, fetchContainersList, fetchContainerDetail]);

  const executeLifecycleOperation = async (containerId, action) => {
    if (!containerId) return;

    setActionError(null);
    setActionNotice(null);
    setBusyAction({ containerId, action });

    try {
      let updatedContainer = null;
      if (action === 'start') {
        updatedContainer = await startDockerContainer(containerId);
      } else if (action === 'stop') {
        updatedContainer = await stopDockerContainer(containerId);
      } else if (action === 'restart') {
        updatedContainer = await restartDockerContainer(containerId);
      } else if (action === 'remove') {
        updatedContainer = await removeDockerContainer(containerId);
      }

      if (!mountedRef.current) return;

      if (updatedContainer) {
        setContainers((prev) =>
          prev.map((item) =>
            item.containerId === containerId ? { ...item, ...updatedContainer } : item
          )
        );
        if (selectedContainerIdRef.current === containerId) {
          setSelectedDetail((prev) =>
            prev ? { ...prev, ...updatedContainer } : updatedContainer
          );
        }
        setActionNotice(
          `Container '${updatedContainer.containerName || containerId}' is now ${updatedContainer.status}.`
        );
      }

      // Authoritative REST reconciliation after applying response immediately
      await fetchContainersList({ silent: true });
      if (selectedContainerIdRef.current === containerId) {
        await fetchContainerDetail(containerId, { silent: true });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeDockerApiError(err, `Failed to ${action} container.`);
      setActionError(
        normalized.errorCode
          ? `[${normalized.errorCode}] ${normalized.message}`
          : normalized.message
      );
      // Reconcile persisted state (e.g., START_PORT_CONFLICT or CleanupPending updated DB)
      await fetchContainersList({ silent: true });
      if (selectedContainerIdRef.current === containerId) {
        await fetchContainerDetail(containerId, { silent: true });
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(null);
      }
    }
  };

  const renderHubBadge = () => {
    if (containerHubState === 'connected') {
      return (
        <span className="docker-badge docker-badge--success" data-testid="containers-hub-status">
          <Wifi size={13} />
          Live Updates Connected
        </span>
      );
    }
    if (containerHubState === 'reconnecting' || containerHubState === 'connecting') {
      return (
        <span className="docker-badge docker-badge--warning" data-testid="containers-hub-status">
          <Activity size={13} />
          {containerHubState === 'reconnecting'
            ? 'Reconnecting (REST Polling Active)'
            : 'Connecting...'}
        </span>
      );
    }
    return (
      <span className="docker-badge docker-badge--neutral" data-testid="containers-hub-status">
        <WifiOff size={13} />
        REST Polling Mode
      </span>
    );
  };

  const renderSafetyBanners = (container) => {
    if (!container) return null;
    return (
      <>
        {container.daemonReachable === false && (
          <div className="docker-banner-warning small mb-3" data-testid="container-daemon-unreachable-banner">
            <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
              <AlertTriangle size={15} />
              <span>Docker Engine Unreachable (Stale Persisted State)</span>
            </div>
            <div>
              The Docker daemon could not be inspected live. Shown values reflect the last persisted database state and do not confirm live container health.
            </div>
          </div>
        )}

        {container.errorCode === 'RECOVERY_OWNERSHIP_AMBIGUITY' && (
          <div className="docker-banner-danger small mb-3" data-testid="container-ownership-ambiguity-banner">
            <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
              <ShieldAlert size={15} />
              <span>Ownership Ambiguity Safety Block (RECOVERY_OWNERSHIP_AMBIGUITY)</span>
            </div>
            <div>
              {container.errorMessage ||
                'A container matching this deterministic name exists on the Docker host with mismatched ownership labels or endpoint fingerprint. Automated cleanup has paused; manual host verification is required.'}
            </div>
          </div>
        )}

        {container.cleanupPending && container.errorCode !== 'RECOVERY_OWNERSHIP_AMBIGUITY' && (
          <div className="docker-banner-warning small mb-3" data-testid="container-cleanup-pending-banner">
            <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
              <AlertTriangle size={15} />
              <span>Cleanup / Reconciliation Pending</span>
            </div>
            <div>
              A previous Docker operation outcome was uncertain or incomplete. Capacity and host-port leases remain protected, Start/Stop/Restart are blocked, and background recovery (or Remove retry) will reconcile state.
            </div>
          </div>
        )}

        {container.errorCode === 'START_PORT_CONFLICT' && (
          <div className="docker-banner-warning small mb-3" data-testid="container-port-conflict-banner">
            <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
              <Network size={15} />
              <span>Host Port Conflict (START_PORT_CONFLICT)</span>
            </div>
            <div>
              {container.errorMessage ||
                `Bound host port ${container.publishedHostPort || ''} is occupied by another process. Free the host port and retry Start, or remove and redeploy.`}
            </div>
          </div>
        )}
      </>
    );
  };

  return (
    <div className="d-flex flex-column gap-4" data-testid="docker-containers-panel">
      {/* Container List Card */}
      <Card className="docker-card">
        <Card.Body className="p-4">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <div>
              <h5 className="mb-1 text-white">Application Containers</h5>
              <div className="small" style={{ color: '#b8a3d9' }}>
                {projectId
                  ? `Showing containers for project ${projectId}`
                  : 'All authenticated user Docker application containers'}
              </div>
            </div>

            <div className="d-flex flex-wrap align-items-center gap-2">
              {renderHubBadge()}

              <Form.Select
                size="sm"
                aria-label="Filter containers by status"
                className="docker-input"
                style={{ width: 'auto' }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                {CONTAINER_STATUS_OPTIONS.map((opt) => (
                  <option key={opt || 'ALL'} value={opt}>
                    {opt || 'All Statuses'}
                  </option>
                ))}
              </Form.Select>

              <Button
                type="button"
                variant="outline-light"
                size="sm"
                onClick={() => {
                  setActionError(null);
                  fetchContainersList({ silent: false });
                  if (selectedContainerIdRef.current) {
                    fetchContainerDetail(selectedContainerIdRef.current, { silent: false });
                  }
                }}
                disabled={listLoading || listRefreshing}
              >
                <RefreshCw size={14} className="me-1" />
                {listRefreshing ? 'Refreshing...' : 'Refresh'}
              </Button>
            </div>
          </div>

          {listError && (
            <Alert variant="danger" className="mb-3" role="alert" data-testid="containers-list-error">
              {listError}
            </Alert>
          )}

          {actionError && (
            <Alert variant="danger" className="mb-3" role="alert" data-testid="containers-action-error">
              {actionError}
            </Alert>
          )}

          {actionNotice && (
            <Alert
              variant="info"
              dismissible
              onClose={() => setActionNotice(null)}
              className="mb-3"
              role="status"
            >
              {actionNotice}
            </Alert>
          )}

          {listLoading ? (
            <div className="text-center py-4" data-testid="containers-loading">
              <Spinner animation="border" variant="light" className="me-2" />
              <span>Loading Docker containers...</span>
            </div>
          ) : containers.length === 0 ? (
            <div className="docker-card-subtle p-4 text-center" data-testid="containers-empty">
              <p className="mb-1 fw-semibold text-white">No Docker containers found</p>
              <p className="mb-0 small" style={{ color: '#b8a3d9' }}>
                {statusFilter
                  ? `No containers match status '${statusFilter}'.`
                  : 'Deploy a verified build image from Builds & Images to manage running containers here.'}
              </p>
            </div>
          ) : (
            <div className="table-responsive">
              <Table hover variant="dark" className="mb-0 align-middle">
                <thead>
                  <tr>
                    <th>Container / Image</th>
                    <th>Status & Health</th>
                    <th>Host Binding / Access</th>
                    <th>Created</th>
                    <th className="text-end">Controls</th>
                  </tr>
                </thead>
                <tbody>
                  {containers.map((container) => {
                    const isSelected = selectedContainerId === container.containerId;
                    const isBusyThis = busyAction?.containerId === container.containerId;
                    const publicUrl = getPublicContainerUrl(container);
                    const bindingText = formatContainerHostBinding(container);

                    const canStart = canStartDockerContainer(container);
                    const canStop = canStopDockerContainer(container);
                    const canRestart = canRestartDockerContainer(container);
                    const canRemove = canRemoveDockerContainer(container);

                    return (
                      <tr
                        key={container.containerId}
                        data-testid={`container-row-${container.containerId}`}
                        className={isSelected ? 'table-active' : ''}
                      >
                        <td>
                          <div className="d-flex flex-wrap align-items-center gap-2">
                            <span className="fw-semibold text-white">
                              {container.containerName || container.containerId}
                            </span>
                            {container.isSimulated && (
                              <span className="docker-badge docker-badge--warning">Simulated</span>
                            )}
                          </div>
                          <div className="small font-monospace" style={{ color: '#b8a3d9' }}>
                            {container.imageTag || 'Unknown image'}
                          </div>
                        </td>
                        <td>
                          <div className="d-flex flex-wrap align-items-center gap-1 mb-1">
                            <span className={`docker-badge ${getStatusBadgeClass(container)}`}>
                              {container.status}
                            </span>
                            <span className={`docker-badge ${getHealthBadgeClass(container.healthStatus)}`}>
                              Health: {container.healthStatus || 'None'}
                            </span>
                          </div>
                          {container.cleanupPending && (
                            <div className="small text-warning">Cleanup Pending</div>
                          )}
                          {container.errorCode === 'RECOVERY_OWNERSHIP_AMBIGUITY' && (
                            <div className="small text-danger">Ownership Ambiguity</div>
                          )}
                          {container.errorCode === 'START_PORT_CONFLICT' && (
                            <div className="small text-warning">Port Conflict</div>
                          )}
                        </td>
                        <td>
                          <div className="small font-monospace text-light-emphasis">
                            {bindingText}
                          </div>
                          {publicUrl ? (
                            <a
                              href={publicUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="small d-inline-flex align-items-center gap-1"
                              style={{ color: '#b89dff' }}
                            >
                              {publicUrl}
                              <ExternalLink size={12} />
                            </a>
                          ) : (
                            <div className="small" style={{ color: '#9ca3af' }}>
                              No public URL
                            </div>
                          )}
                        </td>
                        <td className="small text-light-emphasis">
                          <Clock size={12} className="me-1" />
                          {formatDateTime(container.createdAt)}
                        </td>
                        <td className="text-end">
                          <div className="d-inline-flex flex-wrap justify-content-end gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant={isSelected ? 'primary' : 'outline-light'}
                              className={isSelected ? 'docker-btn-primary' : ''}
                              onClick={() => setSelectedContainerId(container.containerId)}
                            >
                              {isSelected ? 'Inspecting' : 'Inspect'}
                            </Button>
                            {canStart && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline-success"
                                disabled={isBusyThis}
                                onClick={() => executeLifecycleOperation(container.containerId, 'start')}
                              >
                                <Play size={13} className="me-1" />
                                Start
                              </Button>
                            )}
                            {canStop && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline-warning"
                                disabled={isBusyThis}
                                onClick={() => executeLifecycleOperation(container.containerId, 'stop')}
                              >
                                <Square size={13} className="me-1" />
                                Stop
                              </Button>
                            )}
                            {canRestart && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline-info"
                                disabled={isBusyThis}
                                onClick={() => executeLifecycleOperation(container.containerId, 'restart')}
                              >
                                <RotateCw size={13} className="me-1" />
                                Restart
                              </Button>
                            )}
                            {canRemove && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline-danger"
                                disabled={isBusyThis}
                                onClick={() => setConfirmRemoveTarget(container)}
                              >
                                <Trash2 size={13} className="me-1" />
                                {container.cleanupPending ? 'Retry Remove' : 'Remove'}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          )}
        </Card.Body>
      </Card>

      {/* Container Detail, Logs & Statistics View */}
      {selectedContainerId && (
        <Card className="docker-card" data-testid="container-detail-panel">
          <Card.Body className="p-4">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
              <div>
                <h5 className="mb-1 text-white">
                  Container Details:{' '}
                  {selectedDetail?.containerName || selectedContainerId}
                </h5>
                <div className="small" style={{ color: '#b8a3d9' }}>
                  Container ID: <span className="font-monospace">{selectedContainerId}</span>
                </div>
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                {selectedDetail && canStartDockerContainer(selectedDetail) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-success"
                    disabled={busyAction?.containerId === selectedDetail.containerId}
                    onClick={() => executeLifecycleOperation(selectedDetail.containerId, 'start')}
                  >
                    Start
                  </Button>
                )}
                {selectedDetail && canStopDockerContainer(selectedDetail) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-warning"
                    disabled={busyAction?.containerId === selectedDetail.containerId}
                    onClick={() => executeLifecycleOperation(selectedDetail.containerId, 'stop')}
                  >
                    Stop
                  </Button>
                )}
                {selectedDetail && canRestartDockerContainer(selectedDetail) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-info"
                    disabled={busyAction?.containerId === selectedDetail.containerId}
                    onClick={() => executeLifecycleOperation(selectedDetail.containerId, 'restart')}
                  >
                    Restart
                  </Button>
                )}
                {selectedDetail && canRemoveDockerContainer(selectedDetail) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-danger"
                    disabled={busyAction?.containerId === selectedDetail.containerId}
                    onClick={() => setConfirmRemoveTarget(selectedDetail)}
                  >
                    {selectedDetail.cleanupPending ? 'Retry Remove' : 'Remove'}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline-light"
                  onClick={() => setSelectedContainerId(null)}
                >
                  <X size={14} className="me-1" />
                  Close Details
                </Button>
              </div>
            </div>

            {detailError && (
              <Alert variant="danger" role="alert" className="mb-3">
                {detailError}
              </Alert>
            )}

            {detailLoading && !selectedDetail ? (
              <div className="text-center py-4" data-testid="container-detail-loading">
                <Spinner animation="border" variant="light" className="me-2" />
                <span>Inspecting container state...</span>
              </div>
            ) : (
              selectedDetail && (
                <>
                  {renderSafetyBanners(selectedDetail)}

                  {/* Detail Sub-Tabs */}
                  <div className="docker-tabs mb-3" role="tablist" aria-label="Container detail views">
                    <div
                      role="tab"
                      tabIndex={0}
                      aria-selected={detailTab === 'overview'}
                      className={`docker-tab ${detailTab === 'overview' ? 'active' : ''}`}
                      onClick={() => setDetailTab('overview')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setDetailTab('overview');
                      }}
                    >
                      Overview
                    </div>
                    <div
                      role="tab"
                      tabIndex={0}
                      aria-selected={detailTab === 'logs'}
                      className={`docker-tab ${detailTab === 'logs' ? 'active' : ''}`}
                      onClick={() => setDetailTab('logs')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setDetailTab('logs');
                      }}
                    >
                      <Terminal size={14} className="me-1" />
                      Logs
                    </div>
                    <div
                      role="tab"
                      tabIndex={0}
                      aria-selected={detailTab === 'stats'}
                      className={`docker-tab ${detailTab === 'stats' ? 'active' : ''}`}
                      onClick={() => setDetailTab('stats')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setDetailTab('stats');
                      }}
                    >
                      <BarChart3 size={14} className="me-1" />
                      Statistics
                    </div>
                  </div>

                  {/* Overview Sub-Tab */}
                  {detailTab === 'overview' && (
                    <div className="d-flex flex-column gap-3" data-testid="container-detail-overview">
                      <Row className="g-3">
                        <Col sm={6} lg={3}>
                          <div className="docker-stat-tile">
                            <div className="docker-stat-label">Lifecycle Status</div>
                            <div className="mt-1">
                              <span className={`docker-badge ${getStatusBadgeClass(selectedDetail)}`}>
                                {selectedDetail.status}
                              </span>
                            </div>
                            <div className="docker-stat-meta">
                              {selectedDetail.exitCode !== null && selectedDetail.exitCode !== undefined
                                ? `Exit Code: ${selectedDetail.exitCode}`
                                : `Restart: ${selectedDetail.restartPolicy || 'no'}`}
                            </div>
                          </div>
                        </Col>
                        <Col sm={6} lg={3}>
                          <div className="docker-stat-tile">
                            <div className="docker-stat-label">Health Status</div>
                            <div className="mt-1">
                              <span className={`docker-badge ${getHealthBadgeClass(selectedDetail.healthStatus)}`}>
                                {selectedDetail.healthStatus || 'None'}
                              </span>
                            </div>
                            <div className="docker-stat-meta">
                              Daemon: {selectedDetail.daemonReachable === false ? 'Unreachable' : 'Reachable'}
                            </div>
                          </div>
                        </Col>
                        <Col sm={6} lg={3}>
                          <div className="docker-stat-tile">
                            <div className="docker-stat-label">Resource Limits</div>
                            <div className="docker-stat-value fs-6">
                              {selectedDetail.memoryLimitMb} MB / {selectedDetail.cpuLimit} CPU
                            </div>
                            <div className="docker-stat-meta">PIDs Limit: {selectedDetail.pidsLimit}</div>
                          </div>
                        </Col>
                        <Col sm={6} lg={3}>
                          <div className="docker-stat-tile">
                            <div className="docker-stat-label">Host Port & Access</div>
                            <div className="docker-stat-value fs-6 font-monospace">
                              {formatContainerHostBinding(selectedDetail)}
                            </div>
                            <div className="docker-stat-meta">
                              {getPublicContainerUrl(selectedDetail) ? (
                                <a
                                  href={getPublicContainerUrl(selectedDetail)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ color: '#b89dff' }}
                                >
                                  {getPublicContainerUrl(selectedDetail)}
                                </a>
                              ) : (
                                'No public URL configured'
                              )}
                            </div>
                          </div>
                        </Col>
                      </Row>

                      <Row className="g-3">
                        <Col md={6}>
                          <div className="docker-card-subtle p-3 h-100">
                            <div className="fw-semibold small text-white mb-2">Runtime & Network Information</div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Image Tag</span>
                              <span className="docker-keyval-value">{selectedDetail.imageTag}</span>
                            </div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Image ID</span>
                              <span className="docker-keyval-value">{selectedDetail.dockerImageId || 'N/A'}</span>
                            </div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Isolated Network</span>
                              <span className="docker-keyval-value">{selectedDetail.networkName || 'N/A'}</span>
                            </div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Started / Stopped</span>
                              <span className="docker-keyval-value">
                                {selectedDetail.startedAt
                                  ? formatDateTime(selectedDetail.startedAt)
                                  : formatDateTime(selectedDetail.stoppedAt)}
                              </span>
                            </div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Last Synced</span>
                              <span className="docker-keyval-value">
                                {formatDateTime(selectedDetail.lastSyncedAtUtc)}
                              </span>
                            </div>
                          </div>
                        </Col>

                        <Col md={6}>
                          <div className="docker-card-subtle p-3 h-100">
                            <div className="fw-semibold small text-white mb-2">
                              Environment Keys (Values Never Exposed)
                            </div>
                            {Array.isArray(selectedDetail.environmentKeys) &&
                            selectedDetail.environmentKeys.length > 0 ? (
                              <div className="d-flex flex-wrap gap-2 mb-3">
                                {selectedDetail.environmentKeys.map((envKey) => (
                                  <Badge key={envKey} bg="secondary" className="font-monospace">
                                    {envKey}
                                  </Badge>
                                ))}
                              </div>
                            ) : (
                              <div className="small text-light-emphasis mb-3">
                                No custom environment keys configured.
                              </div>
                            )}

                            <div className="fw-semibold small text-white mb-2">Cleanup & Recovery Status</div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Cleanup Pending</span>
                              <span className="docker-keyval-value">
                                {selectedDetail.cleanupPending ? 'Yes' : 'No'}
                              </span>
                            </div>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Error Code</span>
                              <span className="docker-keyval-value">{selectedDetail.errorCode || 'None'}</span>
                            </div>
                            {selectedDetail.errorMessage && (
                              <div className="small text-warning mt-2">{selectedDetail.errorMessage}</div>
                            )}
                          </div>
                        </Col>
                      </Row>
                    </div>
                  )}

                  {/* Logs Sub-Tab */}
                  {detailTab === 'logs' && (
                    <div className="d-flex flex-column gap-3" data-testid="container-detail-logs">
                      <div className="d-flex flex-wrap align-items-end justify-content-between gap-2">
                        <div className="d-flex flex-wrap align-items-end gap-3">
                          <Form.Group controlId="container-logs-tail">
                            <Form.Label className="small text-light-emphasis mb-1">Tail Lines (1–500)</Form.Label>
                            <Form.Control
                              type="number"
                              size="sm"
                              min={1}
                              max={500}
                              className="docker-input"
                              style={{ width: '110px' }}
                              value={logsTail}
                              onChange={(e) => setLogsTail(e.target.value)}
                            />
                          </Form.Group>
                          <Form.Check
                            id="container-logs-timestamps"
                            type="checkbox"
                            label="Include timestamps"
                            checked={logsTimestamps}
                            onChange={(e) => setLogsTimestamps(e.target.checked)}
                          />
                          <Form.Check
                            id="container-logs-autorefresh"
                            type="checkbox"
                            label="Auto-refresh logs (while Running)"
                            checked={logsAutoRefresh}
                            disabled={selectedDetail.status !== 'Running'}
                            onChange={(e) => setLogsAutoRefresh(e.target.checked)}
                          />
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant="outline-light"
                          disabled={logsLoading}
                          onClick={() => fetchLogs(selectedContainerId)}
                        >
                          <RefreshCw size={13} className="me-1" />
                          {logsLoading ? 'Loading Logs...' : 'Refresh Logs'}
                        </Button>
                      </div>

                      {logsError && (
                        <Alert variant="danger" role="alert" className="mb-0" data-testid="container-logs-error">
                          {logsError}
                        </Alert>
                      )}

                      {logsData && (
                        <>
                          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 small text-light-emphasis">
                            <span>
                              Lines: {logsData.lineCount ?? logsData.lines?.length ?? 0} | Daemon:{' '}
                              {logsData.daemonReachable === false ? 'Unreachable' : 'Reachable'}
                            </span>
                            {logsData.truncated && (
                              <span className="docker-badge docker-badge--warning" data-testid="container-logs-truncated">
                                Truncated to bounded backend limit
                              </span>
                            )}
                          </div>

                          <div className="docker-terminal" data-testid="container-logs-output">
                            {Array.isArray(logsData.lines) && logsData.lines.length > 0 ? (
                              logsData.lines.map((line, idx) => (
                                <div key={`${idx}-${line}`} className="docker-terminal-line">
                                  {line}
                                </div>
                              ))
                            ) : (
                              <div className="text-light-emphasis">No log output returned.</div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* Stats Sub-Tab */}
                  {detailTab === 'stats' && (
                    <div className="d-flex flex-column gap-3" data-testid="container-detail-stats">
                      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                        <Form.Check
                          id="container-stats-autorefresh"
                          type="checkbox"
                          label="Auto-refresh one-shot stats (while Running)"
                          checked={statsAutoRefresh}
                          disabled={selectedDetail.status !== 'Running'}
                          onChange={(e) => setStatsAutoRefresh(e.target.checked)}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline-light"
                          disabled={statsLoading}
                          onClick={() => fetchStats(selectedContainerId)}
                        >
                          <RefreshCw size={13} className="me-1" />
                          {statsLoading ? 'Loading Stats...' : 'Refresh Stats'}
                        </Button>
                      </div>

                      {statsError && (
                        <Alert variant="danger" role="alert" className="mb-0" data-testid="container-stats-error">
                          {statsError}
                        </Alert>
                      )}

                      {statsData && (
                        <>
                          <Row className="g-3" data-testid="container-stats-grid">
                            <Col sm={6} lg={3}>
                              <div className="docker-stat-tile">
                                <div className="docker-stat-label">CPU Usage</div>
                                <div className="docker-stat-value">
                                  {statsData.cpuPercent !== null && statsData.cpuPercent !== undefined
                                    ? `${statsData.cpuPercent}%`
                                    : 'N/A'}
                                </div>
                                <div className="docker-stat-meta">
                                  {statsData.isRunning ? 'Container Running' : `Status: ${statsData.status}`}
                                </div>
                              </div>
                            </Col>
                            <Col sm={6} lg={3}>
                              <div className="docker-stat-tile">
                                <div className="docker-stat-label">Memory Usage</div>
                                <div className="docker-stat-value fs-6">
                                  {formatBytes(statsData.memoryUsageBytes)} / {formatBytes(statsData.memoryLimitBytes)}
                                </div>
                                <div className="docker-stat-meta">
                                  {statsData.memoryPercent !== null && statsData.memoryPercent !== undefined
                                    ? `${statsData.memoryPercent}% of limit`
                                    : 'Memory % N/A'}
                                </div>
                              </div>
                            </Col>
                            <Col sm={6} lg={3}>
                              <div className="docker-stat-tile">
                                <div className="docker-stat-label">PIDs</div>
                                <div className="docker-stat-value">
                                  {statsData.pidsCurrent ?? 'N/A'} / {statsData.pidsLimit ?? 'N/A'}
                                </div>
                                <div className="docker-stat-meta">Active / Configured Limit</div>
                              </div>
                            </Col>
                            <Col sm={6} lg={3}>
                              <div className="docker-stat-tile">
                                <div className="docker-stat-label">Network & Block I/O</div>
                                <div className="small text-white font-monospace">
                                  Net: {formatBytes(statsData.networkRxBytes)} / {formatBytes(statsData.networkTxBytes)}
                                </div>
                                <div className="small text-light-emphasis font-monospace mt-1">
                                  Blk: {formatBytes(statsData.blockReadBytes)} / {formatBytes(statsData.blockWriteBytes)}
                                </div>
                              </div>
                            </Col>
                          </Row>
                          <div className="small text-light-emphasis">
                            Captured: {formatDateTime(statsData.capturedAtUtc)} | Daemon:{' '}
                            {statsData.daemonReachable === false ? 'Unreachable' : 'Reachable'}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </>
              )
            )}
          </Card.Body>
        </Card>
      )}

      {/* Destructive Removal Confirmation Modal */}
      <Modal
        show={Boolean(confirmRemoveTarget)}
        onHide={() => setConfirmRemoveTarget(null)}
        centered
        data-testid="confirm-remove-container-modal"
      >
        <Modal.Header
          closeButton
          style={{ backgroundColor: '#2d1b4e', borderColor: '#6c3fb5', color: '#ffffff' }}
        >
          <Modal.Title className="fs-5">
            {confirmRemoveTarget?.cleanupPending
              ? 'Confirm Container Cleanup Retry'
              : 'Confirm Container Removal'}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body style={{ backgroundColor: '#1a0033', color: '#ffffff' }}>
          <p className="mb-2">
            Are you sure you want to remove container{' '}
            <strong className="font-monospace">
              {confirmRemoveTarget?.containerName || confirmRemoveTarget?.containerId}
            </strong>
            ?
          </p>
          <p className="small mb-0" style={{ color: '#b8a3d9' }}>
            {confirmRemoveTarget?.cleanupPending
              ? 'This will retry stopping/removing the Docker container and releasing protected port and capacity leases once removal succeeds.'
              : 'This permanently stops and removes the container and releases its allocated host port and capacity quota.'}
          </p>
        </Modal.Body>
        <Modal.Footer style={{ backgroundColor: '#2d1b4e', borderColor: '#6c3fb5' }}>
          <Button variant="outline-light" onClick={() => setConfirmRemoveTarget(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const targetId = confirmRemoveTarget?.containerId;
              setConfirmRemoveTarget(null);
              executeLifecycleOperation(targetId, 'remove');
            }}
          >
            {confirmRemoveTarget?.cleanupPending ? 'Confirm Retry Remove' : 'Confirm Remove'}
          </Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
};

export default DockerContainersPanel;
