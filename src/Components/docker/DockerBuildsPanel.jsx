import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Col, Row, Spinner, Table } from 'react-bootstrap';
import {
  Activity,
  Ban,
  Box,
  CheckCircle2,
  Clock,
  GitBranch,
  RefreshCw,
  Rocket,
  Terminal,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  cancelDockerBuild,
  getDockerBuild,
  getDockerBuildImage,
  isDockerBuildCancellable,
  isDockerBuildDeployable,
  isDockerBuildTerminal,
  listDockerBuilds,
  normalizeDockerApiError,
} from '../../api/docker';
import { useDockerBuildSubscription, useDockerRealtime } from '../../Contexts/DockerRealtimeContext';
import '../../css/Docker.css';

const DEFAULT_POLL_INTERVAL_MS = 5000;
const MAX_LIMIT = 100;
const SERVER_RESTART_SEQ_GRACE_MS = 1000;
const DETAIL_INSPECT_TIMEOUT_MS = 30000;

function normalizeLimit(limit) {
  const num = Number(limit);
  if (!Number.isFinite(num) || num <= 0) return 25;
  return Math.min(MAX_LIMIT, Math.floor(num));
}

function formatDateTime(value) {
  if (!value) return 'N/A';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'N/A';
  return parsed.toLocaleString();
}

function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return 'N/A';
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(2)} MB`;
  return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function getBuildRepoLabel(build) {
  if (!build) return 'Unknown repository';
  if (build.repoFullName) return build.repoFullName;
  if (build.owner && build.repoName) return `${build.owner}/${build.repoName}`;
  return build.repoName || 'Unknown repository';
}

function getStatusBadgeClass(build) {
  if (!build) return 'docker-badge--neutral';
  if (!isDockerBuildTerminal(build) && build.cancelRequested) {
    return 'docker-badge--warning';
  }
  switch (build.status) {
    case 'Succeeded':
      return 'docker-badge--success';
    case 'Failed':
      return 'docker-badge--danger';
    case 'Cancelled':
      return 'docker-badge--warning';
    case 'Queued':
      return 'docker-badge--neutral';
    case 'DownloadingContext':
    case 'PackagingContext':
    case 'Building':
      return 'docker-badge--info';
    default:
      return 'docker-badge--neutral';
  }
}

function getStatusLabel(build) {
  if (!build) return 'Unknown';
  if (!isDockerBuildTerminal(build) && build.cancelRequested) {
    return `${build.status || 'Active'} (Cancelling...)`;
  }
  return build.status || 'Unknown';
}

function renderDeployabilityBadge(build, verifiedImage = null) {
  if (!build) return null;
  if (build.isSimulated) {
    return (
      <span className="docker-badge docker-badge--warning">
        Simulated (Non-deployable)
      </span>
    );
  }
  if (isDockerBuildDeployable(build, verifiedImage)) {
    return (
      <span className="docker-badge docker-badge--success">
        Deployable
      </span>
    );
  }
  if (build.status === 'Succeeded' && build.isDeployable == null && !verifiedImage) {
    return (
      <span className="docker-badge docker-badge--neutral">
        Verification Pending
      </span>
    );
  }
  if (isDockerBuildTerminal(build)) {
    return (
      <span className="docker-badge docker-badge--neutral">
        Non-deployable
      </span>
    );
  }
  return (
    <span className="docker-badge docker-badge--neutral">
      Pending Build
    </span>
  );
}

/**
 * Merges a newly restored REST logTail with any already-captured live console lines
 * while preventing duplicate entries across overlap windows.
 */
function mergeRestAndLiveLogs(existingLines, restLines) {
  const safeRest = Array.isArray(restLines) ? restLines : [];
  const safeExisting = Array.isArray(existingLines) ? existingLines : [];

  if (safeExisting.length === 0) {
    return { lines: [...safeRest], remainingOverlap: [...safeRest] };
  }
  if (safeRest.length === 0) {
    return { lines: [...safeExisting], remainingOverlap: [] };
  }

  // If REST contains at least as much tail or extends existing prefix/overlap, prefer REST + any extra live suffix.
  const maxOverlap = Math.min(safeRest.length, safeExisting.length);
  for (let k = maxOverlap; k >= 1; k -= 1) {
    let matches = true;
    for (let i = 0; i < k; i += 1) {
      if (safeRest[safeRest.length - k + i] !== safeExisting[i]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      const merged = [...safeRest, ...safeExisting.slice(k)];
      return { lines: merged, remainingOverlap: safeExisting.length === k ? [...safeRest] : [] };
    }
  }

  // Check if REST matches a prefix of existing lines (REST lagged slightly behind SignalR).
  if (safeRest.length <= safeExisting.length) {
    const restIsPrefix = safeRest.every((line, idx) => line === safeExisting[idx]);
    if (restIsPrefix) {
      return { lines: [...safeExisting], remainingOverlap: [] };
    }
  }

  // Fallback: REST is authoritative.
  return { lines: [...safeRest], remainingOverlap: [...safeRest] };
}

/**
 * Appends a single incoming live log line unless it duplicates an entry in the
 * just-hydrated tail overlap window.
 */
function appendLiveLogLine(currentLines, incomingLine, overlapRef, buildId) {
  if (typeof incomingLine !== 'string' || incomingLine.length === 0) {
    return currentLines;
  }

  const remaining = overlapRef.current.get(buildId);
  if (Array.isArray(remaining) && remaining.length > 0) {
    const matchIdx = remaining.indexOf(incomingLine);
    if (matchIdx !== -1) {
      overlapRef.current.set(buildId, remaining.slice(matchIdx + 1));
      return currentLines;
    }
    // Once we move past the hydrated tail into brand-new lines, clear the overlap window
    // so legitimate repeated lines later in the build are preserved.
    overlapRef.current.delete(buildId);
  }

  return [...currentLines, incomingLine];
}

function shouldApplyEventSequence(seqTrackMap, buildId, eventName, payload) {
  if (!buildId || !payload) return false;

  const seq = typeof payload.sequence === 'number' ? payload.sequence : 0;
  const parsedTs = payload.timestamp ? Date.parse(payload.timestamp) : 0;
  const tsMs = Number.isFinite(parsedTs) ? parsedTs : 0;
  const prev = seqTrackMap.get(buildId);

  if (!prev) {
    seqTrackMap.set(buildId, { lastSeq: seq, lastTsMs: tsMs, lastEvent: eventName });
    return true;
  }

  if (seq > 0 && prev.lastSeq > 0) {
    if (seq < prev.lastSeq) {
      const restarted =
        tsMs > 0 && prev.lastTsMs > 0 && tsMs > prev.lastTsMs + SERVER_RESTART_SEQ_GRACE_MS;
      if (!restarted) {
        return false;
      }
      seqTrackMap.set(buildId, { lastSeq: seq, lastTsMs: tsMs, lastEvent: eventName });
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

  seqTrackMap.set(buildId, {
    lastSeq: Math.max(seq, prev.lastSeq),
    lastTsMs: Math.max(tsMs, prev.lastTsMs),
    lastEvent: eventName,
  });
  return true;
}

function applyEventToBuildRecord(existing, payload) {
  if (!existing || !payload) return existing;

  const incomingTerminal =
    payload.isTerminal === true || isDockerBuildTerminal({ status: payload.status });

  // Never let a stale non-terminal SignalR event revert an already-terminal record.
  if (isDockerBuildTerminal(existing) && !incomingTerminal) {
    return existing;
  }

  return {
    ...existing,
    status: payload.status || existing.status,
    phase: payload.phase || existing.phase,
    progressPercent:
      typeof payload.progressPercent === 'number'
        ? payload.progressPercent
        : existing.progressPercent,
    isTerminal: incomingTerminal || existing.isTerminal,
    cancelRequested:
      payload.status === 'Cancelled' ? true : existing.cancelRequested,
  };
}

const DockerBuildsPanel = ({
  projectId = null,
  limit = 25,
  initialSelectedBuildId = null,
  refreshTrigger = 0,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  onDeployBuild = null,
}) => {
  const normalizedLimit = useMemo(() => normalizeLimit(limit), [limit]);
  const { buildHubState, onBuildEvent, onReconcile } = useDockerRealtime();

  const [builds, setBuilds] = useState([]);
  const [listLoading, setListLoading] = useState(true);
  const [listRefreshing, setListRefreshing] = useState(false);
  const [listError, setListError] = useState(null);

  const [selectedBuildId, setSelectedBuildId] = useState(initialSelectedBuildId || null);
  const [inspectingBuildId, setInspectingBuildId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [hydratedBuildId, setHydratedBuildId] = useState(null);
  const [liveLogs, setLiveLogs] = useState([]);

  const [verifiedImage, setVerifiedImage] = useState(null);
  const [imageLoading, setImageLoading] = useState(false);
  const [imageNotice, setImageNotice] = useState(null);

  const [cancellingBuildId, setCancellingBuildId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionNotice, setActionNotice] = useState(null);

  const mountedRef = useRef(true);
  const selectedBuildIdRef = useRef(selectedBuildId);
  const hydratedBuildIdRef = useRef(hydratedBuildId);
  const seqTrackRef = useRef(new Map());
  const pendingEventsRef = useRef(new Map());
  const hydratedOverlapRef = useRef(new Map());
  const inFlightListRef = useRef(false);
  const inFlightInspectRef = useRef(null);
  const inspectTimeoutRef = useRef(null);
  const detailFetchSeqRef = useRef(0);
  const imageFetchKeyRef = useRef(null);
  const loadedImageKeyRef = useRef(null);
  const imageFetchSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      detailFetchSeqRef.current += 1;
      inFlightInspectRef.current = null;
      if (inspectTimeoutRef.current) {
        clearTimeout(inspectTimeoutRef.current);
        inspectTimeoutRef.current = null;
      }
      imageFetchSeqRef.current += 1;
      imageFetchKeyRef.current = null;
      loadedImageKeyRef.current = null;
    };
  }, []);

  useEffect(() => {
    selectedBuildIdRef.current = selectedBuildId;
  }, [selectedBuildId]);

  useEffect(() => {
    hydratedBuildIdRef.current = hydratedBuildId;
  }, [hydratedBuildId]);

  const fetchBuildsList = useCallback(
    async ({ silent = false } = {}) => {
      if (inFlightListRef.current) return null;
      inFlightListRef.current = true;

      if (!silent && mountedRef.current) {
        setListRefreshing(true);
      }

      try {
        const items = await listDockerBuilds({
          projectId: projectId || null,
          limit: normalizedLimit,
        });
        if (!mountedRef.current) return null;

        setBuilds(Array.isArray(items) ? items : []);
        setListError(null);
        return items;
      } catch (err) {
        if (!mountedRef.current) return null;
        const normalized = normalizeDockerApiError(err, 'Failed to load Docker builds.');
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
    [projectId, normalizedLimit]
  );

  const fetchVerifiedImage = useCallback(async (build) => {
    if (!build || build.isSimulated || build.status !== 'Succeeded') {
      loadedImageKeyRef.current = null;
      imageFetchKeyRef.current = null;
      if (mountedRef.current) {
        setVerifiedImage(null);
        setImageNotice(null);
        setImageLoading(false);
      }
      return;
    }

    const cacheKey = `${build.buildId}:${build.dockerImageRecordId || ''}:${build.attemptNumber || 0}`;
    if (loadedImageKeyRef.current === cacheKey) {
      return;
    }

    imageFetchKeyRef.current = cacheKey;
    const imgSeq = ++imageFetchSeqRef.current;
    if (mountedRef.current) {
      setImageLoading(true);
      setImageNotice(null);
    }

    try {
      const image = await getDockerBuildImage(build.buildId);
      if (
        !mountedRef.current ||
        selectedBuildIdRef.current !== build.buildId ||
        imageFetchSeqRef.current !== imgSeq ||
        imageFetchKeyRef.current !== cacheKey
      ) {
        return;
      }
      loadedImageKeyRef.current = cacheKey;
      setVerifiedImage(image);
      setImageNotice(null);
    } catch (err) {
      if (
        !mountedRef.current ||
        selectedBuildIdRef.current !== build.buildId ||
        imageFetchSeqRef.current !== imgSeq
      ) {
        return;
      }
      loadedImageKeyRef.current = null;
      const normalized = normalizeDockerApiError(err, 'Verified image details are not available.');
      setVerifiedImage(null);
      setImageNotice(normalized.message);
    } finally {
      if (
        mountedRef.current &&
        selectedBuildIdRef.current === build.buildId &&
        imageFetchSeqRef.current === imgSeq
      ) {
        setImageLoading(false);
      }
    }
  }, []);

  const fetchBuildDetail = useCallback(
    async (buildId, { isReconcile = false } = {}) => {
      if (!buildId) return null;

      const fetchToken = ++detailFetchSeqRef.current;
      const isSameHydrated = isReconcile && hydratedBuildIdRef.current === buildId;
      let timedOut = false;
      let localTimeoutId = null;

      if (inspectTimeoutRef.current) {
        clearTimeout(inspectTimeoutRef.current);
        inspectTimeoutRef.current = null;
      }

      if (!isSameHydrated && mountedRef.current) {
        inFlightInspectRef.current = buildId;
        setInspectingBuildId(buildId);
        setDetailLoading(true);
        setDetailError(null);

        localTimeoutId = setTimeout(() => {
          if (!mountedRef.current || fetchToken !== detailFetchSeqRef.current) return;
          timedOut = true;
          detailFetchSeqRef.current += 1;
          inFlightInspectRef.current = null;
          inspectTimeoutRef.current = null;
          setInspectingBuildId((prev) => (prev === buildId ? null : prev));
          setDetailLoading(false);
          setDetailError('Inspect request timed out. Please retry inspection.');
        }, DETAIL_INSPECT_TIMEOUT_MS);
        inspectTimeoutRef.current = localTimeoutId;
      }

      try {
        const detail = await getDockerBuild(buildId);
        if (timedOut || !mountedRef.current || selectedBuildIdRef.current !== buildId) return null;
        if (fetchToken !== detailFetchSeqRef.current) return null;

        if (!detail) {
          setSelectedDetail(null);
          setHydratedBuildId(null);
          setLiveLogs([]);
          setDetailError('Build details were not found.');
          return null;
        }

        const restLogTail = Array.isArray(detail.logTail) ? detail.logTail : [];
        const bufferedEvents = pendingEventsRef.current.get(buildId) || [];
        pendingEventsRef.current.delete(buildId);

        setLiveLogs((prevLogs) => {
          const base = isSameHydrated
            ? mergeRestAndLiveLogs(prevLogs, restLogTail)
            : { lines: [...restLogTail], remainingOverlap: [...restLogTail] };

          hydratedOverlapRef.current.set(buildId, base.remainingOverlap);
          let nextLines = base.lines;

          // Flush any live events that arrived while REST hydration was in-flight.
          bufferedEvents.forEach((evt) => {
            if (evt?.payload?.logLine) {
              nextLines = appendLiveLogLine(
                nextLines,
                evt.payload.logLine,
                hydratedOverlapRef,
                buildId
              );
            }
          });

          return nextLines;
        });

        let resolvedDetail = detail;
        bufferedEvents.forEach((evt) => {
          resolvedDetail = applyEventToBuildRecord(resolvedDetail, evt?.payload);
        });

        setSelectedDetail(resolvedDetail);
        setHydratedBuildId(buildId);
        setDetailError(null);

        // Keep summary row synced with authoritative REST state.
        setBuilds((prev) =>
          prev.map((item) => (item.buildId === buildId ? { ...item, ...resolvedDetail } : item))
        );

        if (resolvedDetail.status === 'Succeeded' && !resolvedDetail.isSimulated) {
          fetchVerifiedImage(resolvedDetail);
        } else {
          setVerifiedImage(null);
          setImageNotice(null);
        }

        return resolvedDetail;
      } catch (err) {
        if (timedOut || !mountedRef.current || selectedBuildIdRef.current !== buildId) return null;
        if (fetchToken !== detailFetchSeqRef.current) return null;
        const normalized = normalizeDockerApiError(err, 'Failed to load build details.');
        setDetailError(normalized.message);
        return null;
      } finally {
        if (localTimeoutId) {
          clearTimeout(localTimeoutId);
          if (inspectTimeoutRef.current === localTimeoutId) {
            inspectTimeoutRef.current = null;
          }
        }
        if (!timedOut && fetchToken === detailFetchSeqRef.current) {
          if (inFlightInspectRef.current === buildId) {
            inFlightInspectRef.current = null;
          }
          if (mountedRef.current) {
            setInspectingBuildId((prev) => (prev === buildId ? null : prev));
            setDetailLoading(false);
          }
        }
      }
    },
    [fetchVerifiedImage]
  );

  const handleCloseDetails = useCallback(() => {
    detailFetchSeqRef.current += 1;
    inFlightInspectRef.current = null;
    if (inspectTimeoutRef.current) {
      clearTimeout(inspectTimeoutRef.current);
      inspectTimeoutRef.current = null;
    }
    setInspectingBuildId(null);
    setSelectedBuildId(null);
  }, []);

  const handleInspectBuild = useCallback(
    (buildId) => {
      if (!buildId) return;

      // Ignore duplicate click while an inspection request is already active for this build.
      if (inFlightInspectRef.current === buildId) {
        return;
      }

      if (selectedBuildIdRef.current === buildId) {
        if (detailError) {
          // Retry failed inspection even when the same build row remains selected.
          setHydratedBuildId(null);
          setLiveLogs([]);
          setSelectedDetail(null);
          fetchBuildDetail(buildId, { isReconcile: false });
          return;
        }

        if (hydratedBuildIdRef.current === buildId) {
          handleCloseDetails();
          return;
        }
      }

      setSelectedBuildId(buildId);
    },
    [detailError, fetchBuildDetail, handleCloseDetails]
  );

  // Initial list load and project filter updates
  useEffect(() => {
    setListLoading(true);
    fetchBuildsList({ silent: true });
  }, [fetchBuildsList]);

  // Trigger a lightweight history refresh when a parent workspace signals an external enqueue
  useEffect(() => {
    if (refreshTrigger > 0) {
      fetchBuildsList({ silent: true });
    }
  }, [refreshTrigger, fetchBuildsList]);

  // Select newly enqueued build when parent updates selection prop
  useEffect(() => {
    if (initialSelectedBuildId) {
      setSelectedBuildId(initialSelectedBuildId);
    }
  }, [initialSelectedBuildId]);

  // Hydrate detail whenever selectedBuildId changes
  useEffect(() => {
    pendingEventsRef.current.clear();
    imageFetchSeqRef.current += 1;
    imageFetchKeyRef.current = null;
    loadedImageKeyRef.current = null;
    setVerifiedImage(null);
    setImageNotice(null);
    setImageLoading(false);
    setDetailError(null);

    if (!selectedBuildId) {
      detailFetchSeqRef.current += 1;
      inFlightInspectRef.current = null;
      if (inspectTimeoutRef.current) {
        clearTimeout(inspectTimeoutRef.current);
        inspectTimeoutRef.current = null;
      }
      setInspectingBuildId(null);
      setSelectedDetail(null);
      setHydratedBuildId(null);
      setLiveLogs([]);
      setDetailLoading(false);
      return;
    }

    // Do not display unhydrated console logs from a previous build.
    setHydratedBuildId(null);
    setLiveLogs([]);
    setSelectedDetail(null);
    fetchBuildDetail(selectedBuildId, { isReconcile: false });
  }, [selectedBuildId, fetchBuildDetail]);

  // Global user-scoped build list updates (BuildStatusUpdated / BuildTerminal across all user builds)
  useEffect(() => {
    if (typeof onBuildEvent !== 'function') return undefined;

    const unsubscribe = onBuildEvent(({ eventName, payload }) => {
      const targetId = payload?.buildId;
      if (!targetId || targetId === selectedBuildIdRef.current) {
        return;
      }
      if (!shouldApplyEventSequence(seqTrackRef.current, targetId, eventName, payload)) {
        return;
      }

      setBuilds((prev) =>
        prev.map((item) =>
          item.buildId === targetId ? applyEventToBuildRecord(item, payload) : item
        )
      );

      if (eventName === 'BuildTerminal' || payload.isTerminal) {
        fetchBuildsList({ silent: true });
      }
    });

    return unsubscribe;
  }, [onBuildEvent, fetchBuildsList]);

  // Global reconnect reconciliation for builds list even when no single build is open
  useEffect(() => {
    if (typeof onReconcile !== 'function') return undefined;

    const unsubscribe = onReconcile((info) => {
      if (info?.hubKind === 'builds' && info?.reason === 'reconnected' && !selectedBuildIdRef.current) {
        fetchBuildsList({ silent: true });
      }
    });

    return unsubscribe;
  }, [onReconcile, fetchBuildsList]);

  // Selected-build subscription event handler
  const handleSelectedBuildEvent = useCallback(
    ({ eventName, payload }) => {
      const buildId = payload?.buildId;
      if (!buildId || buildId !== selectedBuildIdRef.current) return;

      if (!shouldApplyEventSequence(seqTrackRef.current, buildId, eventName, payload)) {
        return;
      }

      // If historical logTail hydration is still in flight, buffer live events until hydrated.
      if (hydratedBuildIdRef.current !== buildId) {
        const queued = pendingEventsRef.current.get(buildId) || [];
        pendingEventsRef.current.set(buildId, [...queued, { eventName, payload }]);
        return;
      }

      if (eventName === 'BuildProgress' || payload.logLine) {
        setLiveLogs((prevLines) =>
          appendLiveLogLine(prevLines, payload.logLine, hydratedOverlapRef, buildId)
        );
      }

      setSelectedDetail((prev) => applyEventToBuildRecord(prev, payload));
      setBuilds((prev) =>
        prev.map((item) =>
          item.buildId === buildId ? applyEventToBuildRecord(item, payload) : item
        )
      );

      if (eventName === 'BuildTerminal' || payload.isTerminal) {
        fetchBuildDetail(buildId, { isReconcile: true });
        fetchBuildsList({ silent: true });
      }
    },
    [fetchBuildDetail, fetchBuildsList]
  );

  const handleSelectedBuildReconcile = useCallback(
    (info) => {
      const currentId = selectedBuildIdRef.current;
      if (!currentId || info?.reason !== 'reconnected') return;

      fetchBuildsList({ silent: true });
      fetchBuildDetail(currentId, { isReconcile: true });
    },
    [fetchBuildDetail, fetchBuildsList]
  );

  useDockerBuildSubscription(
    selectedBuildId,
    handleSelectedBuildEvent,
    handleSelectedBuildReconcile
  );

  const hasNonTerminalBuilds = useMemo(() => {
    if (builds.some((b) => !isDockerBuildTerminal(b))) {
      return true;
    }
    if (selectedDetail && !isDockerBuildTerminal(selectedDetail)) {
      return true;
    }
    return false;
  }, [builds, selectedDetail]);

  // Authoritative bounded REST polling while any build is non-terminal; stops when all visible builds are terminal.
  useEffect(() => {
    if (!hasNonTerminalBuilds) {
      return undefined;
    }

    const delayMs = Math.max(250, Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
    const intervalId = setInterval(() => {
      fetchBuildsList({ silent: true });
      if (selectedBuildIdRef.current) {
        fetchBuildDetail(selectedBuildIdRef.current, { isReconcile: true });
      }
    }, delayMs);

    return () => {
      clearInterval(intervalId);
    };
  }, [hasNonTerminalBuilds, pollIntervalMs, fetchBuildsList, fetchBuildDetail]);

  const handleManualRefresh = () => {
    setActionError(null);
    loadedImageKeyRef.current = null;
    fetchBuildsList({ silent: false });
    if (selectedBuildIdRef.current) {
      fetchBuildDetail(selectedBuildIdRef.current, { isReconcile: true });
    }
  };

  const handleCancelBuild = async (buildId) => {
    if (!buildId) return;
    setActionError(null);
    setActionNotice(null);
    setCancellingBuildId(buildId);

    try {
      const result = await cancelDockerBuild(buildId);
      if (!mountedRef.current) return;

      const updated = result?.build;
      if (updated) {
        setBuilds((prev) =>
          prev.map((item) => (item.buildId === buildId ? { ...item, ...updated } : item))
        );

        if (selectedBuildIdRef.current === buildId) {
          setSelectedDetail((prev) => {
            if (!prev) return updated;
            return { ...prev, ...updated };
          });
          if (Array.isArray(updated.logTail) && hydratedBuildIdRef.current === buildId) {
            setLiveLogs((prevLogs) => {
              const merged = mergeRestAndLiveLogs(prevLogs, updated.logTail);
              hydratedOverlapRef.current.set(buildId, merged.remainingOverlap);
              return merged.lines;
            });
          }
          if (updated.status === 'Succeeded' && !updated.isSimulated) {
            fetchVerifiedImage(updated);
          }
        }

        if (updated.status === 'Cancelled' || isDockerBuildTerminal(updated)) {
          setActionNotice(
            updated.status === 'Cancelled'
              ? 'Docker build cancelled.'
              : `Build reached terminal state (${updated.status}).`
          );
        } else if (updated.cancelRequested) {
          setActionNotice('Cancellation requested. Waiting for active build worker to stop.');
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const normalized = normalizeDockerApiError(err, 'Failed to cancel Docker build.');
      setActionError(normalized.message);
    } finally {
      if (mountedRef.current) {
        setCancellingBuildId(null);
      }
    }
  };

  const renderHubBadge = () => {
    if (buildHubState === 'connected') {
      return (
        <span className="docker-badge docker-badge--success" data-testid="builds-hub-status">
          <Wifi size={13} />
          Live Updates Connected
        </span>
      );
    }
    if (buildHubState === 'reconnecting' || buildHubState === 'connecting') {
      return (
        <span className="docker-badge docker-badge--warning" data-testid="builds-hub-status">
          <Activity size={13} />
          {buildHubState === 'reconnecting' ? 'Reconnecting (REST Polling Active)' : 'Connecting...'}
        </span>
      );
    }
    return (
      <span className="docker-badge docker-badge--neutral" data-testid="builds-hub-status">
        <WifiOff size={13} />
        REST Polling Mode
      </span>
    );
  };

  const activeDetail =
    selectedBuildId && hydratedBuildId === selectedBuildId ? selectedDetail : null;

  return (
    <div className="d-flex flex-column gap-4 docker-workspace-stack">
      {/* Build History Card */}
      <Card className="docker-card">
        <Card.Body className="p-4">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
            <div>
              <h5 className="mb-1 text-white">Docker Build History</h5>
              <div className="small" style={{ color: '#b8a3d9' }}>
                {projectId
                  ? `Showing builds for project ${projectId}`
                  : 'All authenticated user Docker image builds'}
              </div>
            </div>
            <div className="d-flex flex-wrap align-items-center gap-2">
              {renderHubBadge()}
              <Button
                type="button"
                variant="outline-light"
                size="sm"
                onClick={handleManualRefresh}
                disabled={listLoading || listRefreshing}
              >
                <RefreshCw size={14} className="me-1" />
                {listRefreshing ? 'Refreshing...' : 'Refresh'}
              </Button>
            </div>
          </div>

          {listError && (
            <Alert variant="danger" className="mb-3" role="alert">
              {listError}
            </Alert>
          )}

          {actionError && (
            <Alert variant="danger" className="mb-3" role="alert">
              {actionError}
            </Alert>
          )}

          {actionNotice && (
            <Alert variant="info" className="mb-3" role="status">
              {actionNotice}
            </Alert>
          )}

          {listLoading ? (
            <div className="text-center py-4" data-testid="builds-loading">
              <Spinner animation="border" variant="light" className="me-2" />
              <span>Loading Docker builds...</span>
            </div>
          ) : builds.length === 0 ? (
            <div className="docker-card-subtle p-4 text-center" data-testid="builds-empty">
              <p className="mb-1 fw-semibold text-white">No Docker builds found</p>
              <p className="mb-0 small" style={{ color: '#b8a3d9' }}>
                {projectId
                  ? 'No Docker image builds have been queued for this project yet.'
                  : 'Enqueue a Docker build from a project or the Build Wizard to view progress and logs here.'}
              </p>
            </div>
          ) : (
            <div className="docker-table-responsive" data-testid="builds-table-responsive">
              <Table hover variant="dark" className="docker-builds-table mb-0 align-middle">
                <thead>
                  <tr>
                    <th className="docker-col-repo">Repository / Branch</th>
                    <th className="docker-col-status">Status & Progress</th>
                    <th className="docker-col-image">Image / Deployability</th>
                    <th className="docker-col-created">Created</th>
                    <th className="docker-col-actions text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {builds.map((build) => {
                    const isSelected = selectedBuildId === build.buildId;
                    const isInspectingThis = inspectingBuildId === build.buildId;
                    const isViewingThis =
                      isSelected &&
                      hydratedBuildId === build.buildId &&
                      !detailError &&
                      !isInspectingThis;
                    const hasInspectError =
                      isSelected &&
                      Boolean(detailError) &&
                      !isInspectingThis;
                    const isCancellingThis = cancellingBuildId === build.buildId;
                    const canCancel = isDockerBuildCancellable(build);
                    const progress = Math.max(0, Math.min(100, Number(build.progressPercent) || 0));

                    return (
                      <tr
                        key={build.buildId}
                        data-testid={`build-row-${build.buildId}`}
                        className={isSelected ? 'table-active' : ''}
                      >
                        <td className="docker-col-repo">
                          <div className="fw-semibold text-white docker-repo-name">{getBuildRepoLabel(build)}</div>
                          <div className="small d-flex flex-wrap align-items-center gap-2" style={{ color: '#b8a3d9' }}>
                            <span>
                              <GitBranch size={12} className="me-1" />
                              {build.branch || 'default'}
                            </span>
                            {build.displayTag && (
                              <Badge bg="secondary">{build.displayTag}</Badge>
                            )}
                          </div>
                        </td>
                        <td className="docker-col-status">
                          <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                            <span className={`docker-badge ${getStatusBadgeClass(build)}`}>
                              {getStatusLabel(build)}
                            </span>
                            <span className="small text-light-emphasis">{progress}%</span>
                          </div>
                          <div className="docker-progress-track">
                            <div
                              className="docker-progress-fill"
                              style={{ width: `${progress}%` }}
                            />
                          </div>
                          {build.phase && (
                            <div className="small mt-1 text-light-emphasis">{build.phase}</div>
                          )}
                        </td>
                        <td className="docker-col-image">
                          <div className="d-flex flex-column gap-1">
                            {renderDeployabilityBadge(build)}
                            {build.canonicalImageTag && (
                              <div className="small font-monospace text-light-emphasis docker-image-tag">
                                {build.canonicalImageTag}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="small text-light-emphasis docker-col-created">
                          <Clock size={12} className="me-1" />
                          {formatDateTime(build.createdAt || build.queuedAt)}
                        </td>
                        <td className="docker-col-actions text-end">
                          <div className="docker-actions-group">
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                isInspectingThis || isViewingThis
                                  ? 'primary'
                                  : hasInspectError
                                    ? 'outline-warning'
                                    : 'outline-light'
                              }
                              className={isInspectingThis || isViewingThis ? 'docker-btn-primary' : ''}
                              disabled={isInspectingThis}
                              onClick={() => handleInspectBuild(build.buildId)}
                            >
                              {isInspectingThis
                                ? 'Inspecting...'
                                : hasInspectError
                                  ? 'Retry Inspect'
                                  : isViewingThis
                                    ? 'Viewing'
                                    : 'Inspect'}
                            </Button>
                            {canCancel && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline-warning"
                                disabled={isCancellingThis}
                                onClick={() => handleCancelBuild(build.buildId)}
                              >
                                {isCancellingThis ? 'Cancelling...' : 'Cancel'}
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

      {/* Selected Build Detail & Live Console */}
      {selectedBuildId && (
        <Card className="docker-card" data-testid="build-detail-panel">
          <Card.Body className="p-4">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
              <div>
                <h5 className="mb-1 text-white d-flex align-items-center gap-2">
                  <Terminal size={18} />
                  <span>Build Details: {activeDetail ? getBuildRepoLabel(activeDetail) : selectedBuildId}</span>
                </h5>
                <div className="small" style={{ color: '#b8a3d9' }}>
                  Build ID: <span className="font-monospace">{selectedBuildId}</span>
                </div>
              </div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                {activeDetail && isDockerBuildCancellable(activeDetail) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-warning"
                    disabled={cancellingBuildId === activeDetail.buildId}
                    onClick={() => handleCancelBuild(activeDetail.buildId)}
                  >
                    <Ban size={14} className="me-1" />
                    {cancellingBuildId === activeDetail.buildId ? 'Cancelling...' : 'Cancel Build'}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline-light"
                  onClick={handleCloseDetails}
                >
                  <X size={14} className="me-1" />
                  Close Details
                </Button>
              </div>
            </div>

            {detailError && (
              <Alert
                variant="danger"
                className="mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2"
                role="alert"
                data-testid="build-detail-error"
              >
                <span>{detailError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline-light"
                  disabled={inspectingBuildId === selectedBuildId}
                  onClick={() => handleInspectBuild(selectedBuildId)}
                >
                  {inspectingBuildId === selectedBuildId ? 'Retrying...' : 'Retry Inspection'}
                </Button>
              </Alert>
            )}

            {detailError && !detailLoading ? null : detailLoading || hydratedBuildId !== selectedBuildId ? (
              <div className="text-center py-4" data-testid="build-detail-loading">
                <Spinner animation="border" variant="light" className="me-2" />
                <span>Loading build details and hydrating historical logs...</span>
              </div>
            ) : (
              activeDetail && (
                <>
                  {/* Cancellation in Progress Banner */}
                  {!isDockerBuildTerminal(activeDetail) && activeDetail.cancelRequested && (
                    <div className="docker-banner-warning small mb-3" data-testid="build-cancelling-banner">
                      <strong>Cancellation in progress:</strong> Durable cancellation was recorded. Waiting for the build worker to stop execution.
                    </div>
                  )}

                  {/* Simulated Build Notice */}
                  {activeDetail.isSimulated && (
                    <div className="docker-banner-warning small mb-3" data-testid="build-simulated-banner">
                      <strong>Simulated Build (Non-deployable):</strong> This build ran against simulated execution mode and cannot produce a deployable container image.
                    </div>
                  )}

                  {/* Failure / Error Details */}
                  {activeDetail.errorMessage && (
                    <div className="docker-banner-danger small mb-3" data-testid="build-error-banner">
                      <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
                        <XCircle size={15} />
                        <span>{activeDetail.errorCode || 'BUILD_ERROR'}</span>
                      </div>
                      <div>{activeDetail.errorMessage}</div>
                    </div>
                  )}

                  {/* Summary Tiles */}
                  <Row className="g-3 mb-3">
                    <Col sm={6} lg={3}>
                      <div className="docker-stat-tile">
                        <div className="docker-stat-label">Status</div>
                        <div className="mt-1">
                          <span className={`docker-badge ${getStatusBadgeClass(activeDetail)}`}>
                            {getStatusLabel(activeDetail)}
                          </span>
                        </div>
                        <div className="docker-stat-meta">Attempt #{activeDetail.attemptNumber || 1}</div>
                      </div>
                    </Col>
                    <Col sm={6} lg={3}>
                      <div className="docker-stat-tile">
                        <div className="docker-stat-label">Phase & Progress</div>
                        <div className="docker-stat-value">{activeDetail.progressPercent ?? 0}%</div>
                        <div className="docker-stat-meta">{activeDetail.phase || 'Pending'}</div>
                      </div>
                    </Col>
                    <Col sm={6} lg={3}>
                      <div className="docker-stat-tile">
                        <div className="docker-stat-label">Branch / Path</div>
                        <div className="docker-stat-value fs-6">{activeDetail.branch || 'default'}</div>
                        <div className="docker-stat-meta">{activeDetail.dockerfilePath || 'Dockerfile'}</div>
                      </div>
                    </Col>
                    <Col sm={6} lg={3}>
                      <div className="docker-stat-tile">
                        <div className="docker-stat-label">Deployability</div>
                        <div className="mt-1">
                          {renderDeployabilityBadge(activeDetail, verifiedImage)}
                        </div>
                        <div className="docker-stat-meta">
                          {activeDetail.completedAt
                            ? `Completed ${formatDateTime(activeDetail.completedAt)}`
                            : `Created ${formatDateTime(activeDetail.createdAt)}`}
                        </div>
                      </div>
                    </Col>
                  </Row>

                  {/* Verified Image Information (Non-simulated Succeeded builds only, no deploy actions in F3C) */}
                  {activeDetail.status === 'Succeeded' && !activeDetail.isSimulated && (
                    <div className="docker-card-subtle p-3 mb-3" data-testid="verified-image-card">
                      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <div className="d-flex align-items-center gap-2 fw-semibold text-white">
                          <Box size={16} />
                          <span>Verified Image Information</span>
                        </div>
                        <div className="d-flex flex-wrap align-items-center gap-2">
                          {verifiedImage && isDockerBuildDeployable(activeDetail, verifiedImage) && (
                            <span className="docker-badge docker-badge--success">
                              <CheckCircle2 size={13} />
                              Verified Image Ready
                            </span>
                          )}
                          {typeof onDeployBuild === 'function' &&
                            !imageLoading &&
                            !imageNotice &&
                            verifiedImage &&
                            !activeDetail.isSimulated &&
                            !verifiedImage.isSimulated &&
                            activeDetail.status === 'Succeeded' &&
                            isDockerBuildTerminal(activeDetail) &&
                            isDockerBuildDeployable(activeDetail, verifiedImage) && (
                              <Button
                                type="button"
                                size="sm"
                                className="docker-btn-primary"
                                onClick={() => onDeployBuild(activeDetail, verifiedImage)}
                              >
                                <Rocket size={14} className="me-1" />
                                Deploy Container
                              </Button>
                            )}
                        </div>
                      </div>

                      {imageLoading ? (
                        <div className="small text-light-emphasis">
                          <Spinner animation="border" size="sm" className="me-2" />
                          Loading verified image metadata...
                        </div>
                      ) : imageNotice ? (
                        <div className="small text-warning">{imageNotice}</div>
                      ) : verifiedImage ? (
                        <Row className="g-2 small">
                          <Col md={6}>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Image Tag</span>
                              <span className="docker-keyval-value">
                                {verifiedImage.displayTag || verifiedImage.imageTag || 'N/A'}
                              </span>
                            </div>
                          </Col>
                          <Col md={6}>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Size</span>
                              <span className="docker-keyval-value">
                                {formatBytes(verifiedImage.sizeBytes)}
                              </span>
                            </div>
                          </Col>
                          <Col md={4}>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">OS / Architecture</span>
                              <span className="docker-keyval-value">
                                {verifiedImage.os || 'unknown'} / {verifiedImage.architecture || 'unknown'}
                              </span>
                            </div>
                          </Col>
                          <Col md={8}>
                            <div className="docker-keyval-row">
                              <span className="docker-keyval-label">Exposed Ports</span>
                              <span className="docker-keyval-value">
                                {Array.isArray(verifiedImage.exposedPorts) &&
                                verifiedImage.exposedPorts.length > 0
                                  ? verifiedImage.exposedPorts.join(', ')
                                  : 'None declared'}
                              </span>
                            </div>
                          </Col>
                        </Row>
                      ) : (
                        <div className="small text-light-emphasis">
                          Image metadata is not yet available.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Live Console */}
                  <div>
                    <div className="d-flex justify-content-between align-items-center mb-2">
                      <span className="fw-semibold small text-white">Build Console</span>
                      <span className="small text-light-emphasis">
                        {liveLogs.length} {liveLogs.length === 1 ? 'line' : 'lines'}
                        {activeDetail.logTruncated ? ' (truncated tail)' : ''}
                      </span>
                    </div>
                    <div className="docker-terminal" data-testid="build-live-console">
                      {liveLogs.length === 0 ? (
                        <div className="text-light-emphasis">Waiting for build output...</div>
                      ) : (
                        liveLogs.map((line, index) => (
                          <div key={`${index}-${line}`} className="docker-terminal-line">
                            {line}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )
            )}
          </Card.Body>
        </Card>
      )}
    </div>
  );
};

export default DockerBuildsPanel;
