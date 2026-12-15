import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as signalR from '@microsoft/signalr';
import { useAuth } from '../Contexts/AuthContext';
import { getApiOrigin } from '../api/docker';

const DockerRealtimeContext = createContext(null);

const RECONNECT_DELAYS_MS = [0, 2000, 5000, 10000, 20000];
const SERVER_RESTART_SEQ_GRACE_MS = 1000;

function readJwtToken() {
  try {
    return localStorage.getItem('jwtToken') || localStorage.getItem('token') || '';
  } catch {
    return '';
  }
}

function getAuthenticatedUserKey(currentUser) {
  return currentUser?.id || currentUser?.userId || currentUser?._id || null;
}

function createHubConnection(hubPath) {
  return new signalR.HubConnectionBuilder()
    .withUrl(`${getApiOrigin()}${hubPath}`, {
      accessTokenFactory: () => readJwtToken(),
    })
    .withAutomaticReconnect(RECONNECT_DELAYS_MS)
    .configureLogging(signalR.LogLevel.Warning)
    .build();
}

function parseTimestampMs(rawTimestamp) {
  if (!rawTimestamp) return 0;
  const parsed = Date.parse(rawTimestamp);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Evaluates whether an incoming SignalR event should be accepted or dropped as duplicate/stale.
 * Protects against duplicate delivery within an active sink run while allowing sequence reset if
 * the backend restarts (>1s newer timestamp with lower sequence number).
 */
export function shouldAcceptSequenceEvent(seqMap, entityId, eventName, payload) {
  if (!entityId || !payload) return false;

  const seq = typeof payload.sequence === 'number' ? payload.sequence : 0;
  const tsMs = parseTimestampMs(payload.timestamp);
  const prev = seqMap.get(entityId);

  if (!prev) {
    seqMap.set(entityId, { lastSeq: seq, lastTsMs: tsMs, lastEvent: eventName });
    return true;
  }

  if (seq > 0 && prev.lastSeq > 0) {
    if (seq < prev.lastSeq) {
      // Lower sequence inside same second window is stale/out-of-order.
      // Lower sequence with strictly newer timestamp (>1s later) indicates backend sink restart.
      const restartedServer = tsMs > 0 && prev.lastTsMs > 0 && tsMs > prev.lastTsMs + SERVER_RESTART_SEQ_GRACE_MS;
      if (!restartedServer) {
        return false;
      }
      seqMap.set(entityId, { lastSeq: seq, lastTsMs: tsMs, lastEvent: eventName });
      return true;
    }

    if (seq === prev.lastSeq) {
      if (eventName === prev.lastEvent || (tsMs > 0 && prev.lastTsMs > 0 && tsMs <= prev.lastTsMs)) {
        return false;
      }
    }
  }

  seqMap.set(entityId, { lastSeq: Math.max(seq, prev.lastSeq), lastTsMs: Math.max(tsMs, prev.lastTsMs), lastEvent: eventName });
  return true;
}

export function DockerRealtimeProvider({ children }) {
  const { currentUser } = useAuth();
  const userKey = getAuthenticatedUserKey(currentUser);

  const [buildHubState, setBuildHubState] = useState('disconnected');
  const [containerHubState, setContainerHubState] = useState('disconnected');
  const [buildReconnectCount, setBuildReconnectCount] = useState(0);
  const [containerReconnectCount, setContainerReconnectCount] = useState(0);

  const buildConnRef = useRef(null);
  const containerConnRef = useRef(null);

  const buildSubsRef = useRef(new Map()); // buildId -> refCount
  const containerSubsRef = useRef(new Map()); // containerId -> refCount

  const buildSeqRef = useRef(new Map());
  const containerSeqRef = useRef(new Map());

  const buildListenersRef = useRef(new Set());
  const containerListenersRef = useRef(new Set());
  const reconcileListenersRef = useRef(new Set());

  const invokeSafely = useCallback(async (conn, method, arg) => {
    if (!conn || conn.state !== signalR.HubConnectionState.Connected) {
      return;
    }
    try {
      await conn.invoke(method, arg);
    } catch (err) {
      console.warn(`[DockerRealtime] ${method}(${arg}) skipped/failed:`, err?.message || err);
    }
  }, []);

  const notifyReconcile = useCallback((hubKind, reason) => {
    reconcileListenersRef.current.forEach((cb) => {
      try {
        cb({ hubKind, reason, at: Date.now() });
      } catch (err) {
        console.warn('[DockerRealtime] Reconcile listener error:', err);
      }
    });
  }, []);

  useEffect(() => {
    const buildSeqMap = buildSeqRef.current;
    const containerSeqMap = containerSeqRef.current;

    if (!userKey || !readJwtToken()) {
      buildSeqMap.clear();
      containerSeqMap.clear();
      setBuildHubState('disconnected');
      setContainerHubState('disconnected');
      return undefined;
    }

    let cancelled = false;
    const buildConn = createHubConnection('/hubs/docker-builds');
    const containerConn = createHubConnection('/hubs/docker-containers');
    buildConnRef.current = buildConn;
    containerConnRef.current = containerConn;

    const handleBuildEvent = (eventName) => (payload) => {
      const buildId = payload?.buildId;
      if (!shouldAcceptSequenceEvent(buildSeqMap, buildId, eventName, payload)) {
        return;
      }
      buildListenersRef.current.forEach((listener) => {
        try {
          listener({ eventName, payload });
        } catch (err) {
          console.warn('[DockerRealtime] Build event listener error:', err);
        }
      });
    };

    const handleContainerEvent = (eventName) => (payload) => {
      const containerId = payload?.containerId;
      if (!shouldAcceptSequenceEvent(containerSeqMap, containerId, eventName, payload)) {
        return;
      }
      containerListenersRef.current.forEach((listener) => {
        try {
          listener({ eventName, payload });
        } catch (err) {
          console.warn('[DockerRealtime] Container event listener error:', err);
        }
      });
    };

    buildConn.on('BuildStatusUpdated', handleBuildEvent('BuildStatusUpdated'));
    buildConn.on('BuildTerminal', handleBuildEvent('BuildTerminal'));
    buildConn.on('BuildProgress', handleBuildEvent('BuildProgress'));

    containerConn.on('ContainerStatusUpdated', handleContainerEvent('ContainerStatusUpdated'));
    containerConn.on('ContainerCritical', handleContainerEvent('ContainerCritical'));
    containerConn.on('ContainerHealthUpdated', handleContainerEvent('ContainerHealthUpdated'));

    buildConn.onreconnecting(() => {
      if (!cancelled) setBuildHubState('reconnecting');
    });
    buildConn.onreconnected(async () => {
      if (cancelled) return;
      setBuildHubState('connected');
      setBuildReconnectCount((c) => c + 1);
      for (const [id, count] of buildSubsRef.current.entries()) {
        if (count > 0) await invokeSafely(buildConn, 'SubscribeBuild', id);
      }
      notifyReconcile('builds', 'reconnected');
    });
    buildConn.onclose(() => {
      if (!cancelled) setBuildHubState('disconnected');
    });

    containerConn.onreconnecting(() => {
      if (!cancelled) setContainerHubState('reconnecting');
    });
    containerConn.onreconnected(async () => {
      if (cancelled) return;
      setContainerHubState('connected');
      setContainerReconnectCount((c) => c + 1);
      for (const [id, count] of containerSubsRef.current.entries()) {
        if (count > 0) await invokeSafely(containerConn, 'SubscribeContainer', id);
      }
      notifyReconcile('containers', 'reconnected');
    });
    containerConn.onclose(() => {
      if (!cancelled) setContainerHubState('disconnected');
    });

    const startConnection = async (conn, setState, subscribeMethod, subsRef, hubKind) => {
      setState('connecting');
      try {
        await conn.start();
        if (cancelled) {
          await conn.stop().catch(() => {});
          return;
        }
        setState('connected');
        for (const [id, count] of subsRef.current.entries()) {
          if (count > 0) await invokeSafely(conn, subscribeMethod, id);
        }
        notifyReconcile(hubKind, 'connected');
      } catch (err) {
        if (!cancelled) {
          setState('error');
          console.warn(`[DockerRealtime] ${hubKind} hub connection failed (REST polling remains authoritative):`, err?.message || err);
        }
      }
    };

    startConnection(buildConn, setBuildHubState, 'SubscribeBuild', buildSubsRef, 'builds');
    startConnection(containerConn, setContainerHubState, 'SubscribeContainer', containerSubsRef, 'containers');

    return () => {
      cancelled = true;
      buildConnRef.current = null;
      containerConnRef.current = null;
      buildSeqMap.clear();
      containerSeqMap.clear();

      buildConn.stop().catch(() => {});
      containerConn.stop().catch(() => {});
      setBuildHubState('disconnected');
      setContainerHubState('disconnected');
    };
  }, [userKey, invokeSafely, notifyReconcile]);

  const subscribeBuild = useCallback(async (buildId) => {
    const trimmed = typeof buildId === 'string' ? buildId.trim() : '';
    if (!trimmed) return;

    const current = buildSubsRef.current.get(trimmed) || 0;
    buildSubsRef.current.set(trimmed, current + 1);
    if (current === 0) {
      await invokeSafely(buildConnRef.current, 'SubscribeBuild', trimmed);
    }
  }, [invokeSafely]);

  const unsubscribeBuild = useCallback(async (buildId) => {
    const trimmed = typeof buildId === 'string' ? buildId.trim() : '';
    if (!trimmed) return;

    const current = buildSubsRef.current.get(trimmed) || 0;
    if (current <= 1) {
      buildSubsRef.current.delete(trimmed);
      if (current === 1) {
        await invokeSafely(buildConnRef.current, 'UnsubscribeBuild', trimmed);
      }
    } else {
      buildSubsRef.current.set(trimmed, current - 1);
    }
  }, [invokeSafely]);

  const subscribeContainer = useCallback(async (containerId) => {
    const trimmed = typeof containerId === 'string' ? containerId.trim() : '';
    if (!trimmed) return;

    const current = containerSubsRef.current.get(trimmed) || 0;
    containerSubsRef.current.set(trimmed, current + 1);
    if (current === 0) {
      await invokeSafely(containerConnRef.current, 'SubscribeContainer', trimmed);
    }
  }, [invokeSafely]);

  const unsubscribeContainer = useCallback(async (containerId) => {
    const trimmed = typeof containerId === 'string' ? containerId.trim() : '';
    if (!trimmed) return;

    const current = containerSubsRef.current.get(trimmed) || 0;
    if (current <= 1) {
      containerSubsRef.current.delete(trimmed);
      if (current === 1) {
        await invokeSafely(containerConnRef.current, 'UnsubscribeContainer', trimmed);
      }
    } else {
      containerSubsRef.current.set(trimmed, current - 1);
    }
  }, [invokeSafely]);

  const onBuildEvent = useCallback((listener) => {
    buildListenersRef.current.add(listener);
    return () => {
      buildListenersRef.current.delete(listener);
    };
  }, []);

  const onContainerEvent = useCallback((listener) => {
    containerListenersRef.current.add(listener);
    return () => {
      containerListenersRef.current.delete(listener);
    };
  }, []);

  const onReconcile = useCallback((listener) => {
    reconcileListenersRef.current.add(listener);
    return () => {
      reconcileListenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo(() => ({
    buildHubState,
    containerHubState,
    buildReconnectCount,
    containerReconnectCount,
    subscribeBuild,
    unsubscribeBuild,
    subscribeContainer,
    unsubscribeContainer,
    onBuildEvent,
    onContainerEvent,
    onReconcile,
  }), [
    buildHubState,
    containerHubState,
    buildReconnectCount,
    containerReconnectCount,
    subscribeBuild,
    unsubscribeBuild,
    subscribeContainer,
    unsubscribeContainer,
    onBuildEvent,
    onContainerEvent,
    onReconcile,
  ]);

  return (
    <DockerRealtimeContext.Provider value={value}>
      {children}
    </DockerRealtimeContext.Provider>
  );
}

export function useDockerRealtime() {
  const ctx = useContext(DockerRealtimeContext);
  if (!ctx) {
    throw new Error('useDockerRealtime must be used within a DockerRealtimeProvider');
  }
  return ctx;
}

/**
 * Convenience hook for subscribing to a specific build group and reconciling on SignalR events/reconnects.
 */
export function useDockerBuildSubscription(buildId, onEvent, onReconcile = null) {
  const { subscribeBuild, unsubscribeBuild, onBuildEvent, onReconcile: registerReconcile } = useDockerRealtime();
  const onEventRef = useRef(onEvent);
  const onReconcileRef = useRef(onReconcile);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    onReconcileRef.current = onReconcile;
  }, [onReconcile]);

  useEffect(() => {
    if (!buildId) return undefined;

    subscribeBuild(buildId);
    const offEvent = onBuildEvent((evt) => {
      if (evt?.payload?.buildId === buildId && onEventRef.current) {
        onEventRef.current(evt);
      }
    });
    const offReconcile = registerReconcile((info) => {
      if (info?.hubKind === 'builds' && onReconcileRef.current) {
        onReconcileRef.current(info);
      }
    });

    return () => {
      offEvent();
      offReconcile();
      unsubscribeBuild(buildId);
    };
  }, [buildId, subscribeBuild, unsubscribeBuild, onBuildEvent, registerReconcile]);
}

/**
 * Convenience hook for subscribing to a specific container group and reconciling on SignalR events/reconnects.
 */
export function useDockerContainerSubscription(containerId, onEvent, onReconcile = null) {
  const { subscribeContainer, unsubscribeContainer, onContainerEvent, onReconcile: registerReconcile } = useDockerRealtime();
  const onEventRef = useRef(onEvent);
  const onReconcileRef = useRef(onReconcile);

  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    onReconcileRef.current = onReconcile;
  }, [onReconcile]);

  useEffect(() => {
    if (!containerId) return undefined;

    subscribeContainer(containerId);
    const offEvent = onContainerEvent((evt) => {
      if (evt?.payload?.containerId === containerId && onEventRef.current) {
        onEventRef.current(evt);
      }
    });
    const offReconcile = registerReconcile((info) => {
      if (info?.hubKind === 'containers' && onReconcileRef.current) {
        onReconcileRef.current(info);
      }
    });

    return () => {
      offEvent();
      offReconcile();
      unsubscribeContainer(containerId);
    };
  }, [containerId, subscribeContainer, unsubscribeContainer, onContainerEvent, registerReconcile]);
}
