import React from 'react';
import { render, act } from '@testing-library/react';
import {
  DockerRealtimeProvider,
  shouldAcceptSequenceEvent,
  useDockerBuildSubscription,
  useDockerContainerSubscription,
  useDockerRealtime,
} from '../Contexts/DockerRealtimeContext';

const mockCreatedConnections = [];

jest.mock('@microsoft/signalr', () => {
  const HubConnectionState = {
    Disconnected: 'Disconnected',
    Connecting: 'Connecting',
    Connected: 'Connected',
    Reconnecting: 'Reconnecting',
  };

  class MockHubConnection {
    constructor(url, options) {
      this.url = url;
      this.options = options;
      this.state = HubConnectionState.Disconnected;
      this.handlers = {};
      this.onreconnectingCb = null;
      this.onreconnectedCb = null;
      this.oncloseCb = null;
      this.start = jest.fn(async () => {
        this.state = HubConnectionState.Connected;
      });
      this.stop = jest.fn(async () => {
        this.state = HubConnectionState.Disconnected;
        if (this.oncloseCb) this.oncloseCb();
      });
      this.invoke = jest.fn(async () => {});
    }

    on(eventName, cb) {
      this.handlers[eventName] = cb;
    }

    onreconnecting(cb) {
      this.onreconnectingCb = cb;
    }

    onreconnected(cb) {
      this.onreconnectedCb = cb;
    }

    onclose(cb) {
      this.oncloseCb = cb;
    }

    triggerServerEvent(eventName, payload) {
      if (this.handlers[eventName]) {
        this.handlers[eventName](payload);
      }
    }

    async triggerReconnected() {
      this.state = HubConnectionState.Connected;
      if (this.onreconnectedCb) {
        await this.onreconnectedCb();
      }
    }
  }

  class HubConnectionBuilder {
    withUrl(url, options) {
      this._url = url;
      this._options = options;
      return this;
    }
    withAutomaticReconnect() {
      return this;
    }
    configureLogging() {
      return this;
    }
    build() {
      const conn = new MockHubConnection(this._url, this._options);
      mockCreatedConnections.push(conn);
      return conn;
    }
  }

  return {
    __esModule: true,
    HubConnectionBuilder,
    HubConnectionState,
    LogLevel: { Warning: 3 },
  };
});

let mockUser = null;
jest.mock('../Contexts/AuthContext', () => ({
  useAuth: () => ({ currentUser: mockUser }),
}));

function TestSubscriber({ buildId, containerId, onBuildEvt, onContainerEvt, onReconcile, onState }) {
  const ctx = useDockerRealtime();
  useDockerBuildSubscription(buildId, onBuildEvt, onReconcile);
  useDockerContainerSubscription(containerId, onContainerEvt, onReconcile);
  React.useEffect(() => {
    if (onState) onState(ctx);
  }, [ctx, onState]);
  return null;
}

describe('DockerRealtimeContext', () => {
  beforeEach(() => {
    mockCreatedConnections.length = 0;
    mockUser = null;
    localStorage.clear();
  });

  test('does not connect when unauthenticated', () => {
    render(
      <DockerRealtimeProvider>
        <div>child</div>
      </DockerRealtimeProvider>
    );
    expect(mockCreatedConnections).toHaveLength(0);
  });

  test('connects both Docker hubs once with accessTokenFactory, deduplicates sequence events, ref-counts subscriptions, and reconciles on reconnect', async () => {
    mockUser = { id: 'user-123' };
    localStorage.setItem('jwtToken', 'jwt-secret-token');

    const buildEvents = [];
    const containerEvents = [];
    const reconcileCalls = [];

    const { rerender, unmount } = render(
      <DockerRealtimeProvider>
        <TestSubscriber
          buildId="b-1"
          containerId="c-1"
          onBuildEvt={(e) => buildEvents.push(e)}
          onContainerEvt={(e) => containerEvents.push(e)}
          onReconcile={(r) => reconcileCalls.push(r)}
        />
        <TestSubscriber
          buildId="b-1"
          containerId="c-1"
          onBuildEvt={() => {}}
          onContainerEvt={() => {}}
        />
      </DockerRealtimeProvider>
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockCreatedConnections).toHaveLength(2);
    const buildConn = mockCreatedConnections.find((c) => c.url.endsWith('/hubs/docker-builds'));
    const ctrConn = mockCreatedConnections.find((c) => c.url.endsWith('/hubs/docker-containers'));
    expect(buildConn).toBeDefined();
    expect(ctrConn).toBeDefined();
    expect(buildConn.options.accessTokenFactory()).toBe('jwt-secret-token');
    expect(ctrConn.options.accessTokenFactory()).toBe('jwt-secret-token');

    // Ref-counting ensures only ONE SubscribeBuild and ONE SubscribeContainer invoke for two mounted consumers
    expect(buildConn.invoke).toHaveBeenCalledTimes(1);
    expect(buildConn.invoke).toHaveBeenCalledWith('SubscribeBuild', 'b-1');
    expect(ctrConn.invoke).toHaveBeenCalledTimes(1);
    expect(ctrConn.invoke).toHaveBeenCalledWith('SubscribeContainer', 'c-1');

    // Duplicate sequence dedupe
    act(() => {
      buildConn.triggerServerEvent('BuildStatusUpdated', { buildId: 'b-1', status: 'Building', sequence: 2, timestamp: '2026-12-14T00:00:02Z' });
      buildConn.triggerServerEvent('BuildStatusUpdated', { buildId: 'b-1', status: 'Building', sequence: 2, timestamp: '2026-12-14T00:00:02Z' });
      buildConn.triggerServerEvent('BuildProgress', { buildId: 'b-1', logLine: 'Step 1', sequence: 1, timestamp: '2026-12-14T00:00:01Z' });
      ctrConn.triggerServerEvent('ContainerHealthUpdated', { containerId: 'c-1', healthStatus: 'Healthy', sequence: 1, timestamp: '2026-12-14T00:00:03Z' });
      ctrConn.triggerServerEvent('ContainerHealthUpdated', { containerId: 'c-1', healthStatus: 'Healthy', sequence: 1, timestamp: '2026-12-14T00:00:03Z' });
    });

    expect(buildEvents).toHaveLength(1);
    expect(containerEvents).toHaveLength(1);

    // Reconnect resubscribes active groups and fires REST reconciliation callback
    await act(async () => {
      await ctrConn.triggerReconnected();
    });
    expect(ctrConn.invoke).toHaveBeenCalledWith('SubscribeContainer', 'c-1');
    expect(reconcileCalls.some((r) => r.hubKind === 'containers' && r.reason === 'reconnected')).toBe(true);

    // Logout closes both connections cleanly
    mockUser = null;
    rerender(
      <DockerRealtimeProvider>
        <div>logged out</div>
      </DockerRealtimeProvider>
    );
    expect(buildConn.stop).toHaveBeenCalled();
    expect(ctrConn.stop).toHaveBeenCalled();

    unmount();
  });

  test('shouldAcceptSequenceEvent handles duplicate drops and server restart sequence resets', () => {
    const map = new Map();
    expect(shouldAcceptSequenceEvent(map, 'c1', 'ContainerStatusUpdated', { sequence: 5, timestamp: '2026-12-14T10:00:00Z' })).toBe(true);
    expect(shouldAcceptSequenceEvent(map, 'c1', 'ContainerStatusUpdated', { sequence: 5, timestamp: '2026-12-14T10:00:00Z' })).toBe(false);
    expect(shouldAcceptSequenceEvent(map, 'c1', 'ContainerStatusUpdated', { sequence: 3, timestamp: '2026-12-14T10:00:00Z' })).toBe(false);
    // Restarted sink >1s later resets sequence back to 1
    expect(shouldAcceptSequenceEvent(map, 'c1', 'ContainerCritical', { sequence: 1, timestamp: '2026-12-14T10:00:05Z' })).toBe(true);
  });
});
