import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DockerRealtimeProvider } from '../Contexts/DockerRealtimeContext';
import DockerContainersPanel from '../Components/docker/DockerContainersPanel';
import * as dockerApi from '../api/docker';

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

jest.mock('../Contexts/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'user-1' } }),
}));

jest.mock('../api/apiClient', () => ({
  __esModule: true,
  default: {
    defaults: { baseURL: 'http://localhost:5280/api' },
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('../api/docker', () => {
  const actual = jest.requireActual('../api/docker');
  return {
    ...actual,
    listDockerContainers: jest.fn(),
    getDockerContainer: jest.fn(),
    startDockerContainer: jest.fn(),
    stopDockerContainer: jest.fn(),
    restartDockerContainer: jest.fn(),
    removeDockerContainer: jest.fn(),
    getDockerContainerLogs: jest.fn(),
    getDockerContainerStats: jest.fn(),
  };
});

function getContainerConn() {
  return mockCreatedConnections.find((c) => c.url.endsWith('/hubs/docker-containers'));
}

function renderWithRealtime(ui) {
  return render(<DockerRealtimeProvider>{ui}</DockerRealtimeProvider>);
}

const baseRunningContainer = {
  containerId: 'c1',
  projectId: 'proj-1',
  buildId: 'b1',
  dockerImageRecordId: 'img-1',
  dockerImageId: 'sha256:img1',
  imageTag: 'swiftdeploy/acme-web:b1',
  containerName: 'swiftdeploy-app-c1',
  status: 'Running',
  healthStatus: 'Healthy',
  networkName: 'swiftdeploy-net-u-abc',
  hostBindAddress: '127.0.0.1',
  containerPort: 8080,
  publishedHostPort: 10050,
  accessUrl: null,
  environmentKeys: ['API_SECRET', 'NODE_ENV'],
  memoryLimitMb: 512,
  cpuLimit: 0.5,
  pidsLimit: 128,
  restartPolicy: 'no',
  isSimulated: false,
  cleanupPending: false,
  daemonReachable: true,
  runtimeReady: true,
  createdAt: '2026-12-14T06:00:00Z',
};

describe('DockerContainersPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreatedConnections.length = 0;
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('jwtToken', 'test-jwt-token');
    dockerApi.listDockerContainers.mockResolvedValue([]);
    dockerApi.getDockerContainer.mockResolvedValue(null);
    dockerApi.startDockerContainer.mockResolvedValue(null);
    dockerApi.stopDockerContainer.mockResolvedValue(null);
    dockerApi.restartDockerContainer.mockResolvedValue(null);
    dockerApi.removeDockerContainer.mockResolvedValue(null);
    dockerApi.getDockerContainerLogs.mockResolvedValue(null);
    dockerApi.getDockerContainerStats.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
  });

  test('loads containers with projectId and status filter, renders diagnostic host binding vs AccessUrl safely', async () => {
    const publicContainer = {
      ...baseRunningContainer,
      containerId: 'c2',
      containerName: 'swiftdeploy-app-c2',
      publishedHostPort: 10051,
      accessUrl: 'https://apps.example.com:10051',
    };

    dockerApi.listDockerContainers
      .mockResolvedValueOnce([baseRunningContainer, publicContainer])
      .mockResolvedValueOnce([baseRunningContainer]);

    renderWithRealtime(<DockerContainersPanel projectId="proj-1" limit={10} />);

    await waitFor(() => {
      expect(dockerApi.listDockerContainers).toHaveBeenCalledWith({
        projectId: 'proj-1',
        status: null,
        limit: 10,
      });
    });

    const row1 = await screen.findByTestId('container-row-c1');
    expect(row1).toHaveTextContent('127.0.0.1:10050 -> :8080');
    expect(within(row1).getByText('No public URL')).toBeInTheDocument();
    expect(within(row1).queryByRole('link')).not.toBeInTheDocument();

    const row2 = screen.getByTestId('container-row-c2');
    const link = within(row2).getByRole('link', { name: 'https://apps.example.com:10051' });
    expect(link).toHaveAttribute('href', 'https://apps.example.com:10051');

    // Status filter
    await userEvent.selectOptions(screen.getByLabelText(/Filter containers by status/i), 'Running');
    await waitFor(() => {
      expect(dockerApi.listDockerContainers).toHaveBeenCalledWith({
        projectId: 'proj-1',
        status: 'Running',
        limit: 10,
      });
    });

    // Single container hub created
    expect(mockCreatedConnections.filter((c) => c.url.endsWith('/hubs/docker-containers'))).toHaveLength(1);
  });

  test('executes stop/start/restart and confirmed remove with immediate state update and REST reconciliation', async () => {
    const stoppedContainer = {
      ...baseRunningContainer,
      status: 'Stopped',
      healthStatus: 'None',
      exitCode: 0,
    };
    const removedContainer = {
      ...stoppedContainer,
      status: 'Removed',
      publishedHostPort: null,
    };

    dockerApi.listDockerContainers
      .mockResolvedValueOnce([baseRunningContainer])
      .mockResolvedValueOnce([stoppedContainer])
      .mockResolvedValueOnce([baseRunningContainer])
      .mockResolvedValueOnce([baseRunningContainer])
      .mockResolvedValue([removedContainer]);

    dockerApi.stopDockerContainer.mockResolvedValueOnce(stoppedContainer);
    dockerApi.startDockerContainer.mockResolvedValueOnce(baseRunningContainer);
    dockerApi.restartDockerContainer.mockResolvedValueOnce(baseRunningContainer);
    dockerApi.removeDockerContainer.mockResolvedValueOnce(removedContainer);

    renderWithRealtime(<DockerContainersPanel />);
    const row = await screen.findByTestId('container-row-c1');

    // Running -> Stop & Restart enabled, Start disabled
    expect(within(row).getByRole('button', { name: /^Stop$/i })).toBeEnabled();
    expect(within(row).getByRole('button', { name: /^Restart$/i })).toBeEnabled();
    expect(within(row).queryByRole('button', { name: /^Start$/i })).not.toBeInTheDocument();

    await userEvent.click(within(row).getByRole('button', { name: /^Stop$/i }));
    await waitFor(() => expect(dockerApi.stopDockerContainer).toHaveBeenCalledWith('c1'));
    expect(await screen.findByTestId('container-row-c1')).toHaveTextContent('Stopped');

    // Stopped -> Start enabled
    await userEvent.click(within(screen.getByTestId('container-row-c1')).getByRole('button', { name: /^Start$/i }));
    await waitFor(() => expect(dockerApi.startDockerContainer).toHaveBeenCalledWith('c1'));
    expect(await screen.findByTestId('container-row-c1')).toHaveTextContent('Running');

    // Restart
    await userEvent.click(within(screen.getByTestId('container-row-c1')).getByRole('button', { name: /^Restart$/i }));
    await waitFor(() => expect(dockerApi.restartDockerContainer).toHaveBeenCalledWith('c1'));
    await waitFor(() => {
      expect(within(screen.getByTestId('container-row-c1')).getByRole('button', { name: /^Remove$/i })).toBeEnabled();
    });

    // Destructive Remove requires confirmation modal
    await userEvent.click(within(screen.getByTestId('container-row-c1')).getByRole('button', { name: /^Remove$/i }));
    const confirmModal = await screen.findByTestId('confirm-remove-container-modal');
    await userEvent.click(within(confirmModal).getByRole('button', { name: /Confirm Remove/i }));
    await waitFor(() => expect(dockerApi.removeDockerContainer).toHaveBeenCalledWith('c1'));
    expect(await screen.findByTestId('container-row-c1')).toHaveTextContent('Removed');
  });

  test('handles CleanupPending, RECOVERY_OWNERSHIP_AMBIGUITY, START_PORT_CONFLICT, and DaemonReachable === false safely', async () => {
    const cleanupItem = {
      ...baseRunningContainer,
      containerId: 'c-clean',
      containerName: 'swiftdeploy-app-clean',
      status: 'Removing',
      cleanupPending: true,
    };
    const ambiguousItem = {
      ...baseRunningContainer,
      containerId: 'c-amb',
      containerName: 'swiftdeploy-app-amb',
      status: 'Stopped',
      cleanupPending: true,
      errorCode: 'RECOVERY_OWNERSHIP_AMBIGUITY',
      errorMessage: 'Container name exists with foreign labels.',
    };
    const conflictDetail = {
      ...baseRunningContainer,
      containerId: 'c-conflict',
      containerName: 'swiftdeploy-app-conflict',
      status: 'Stopped',
      cleanupPending: false,
      daemonReachable: false,
      errorCode: 'START_PORT_CONFLICT',
      errorMessage: 'Port 10050 is already bound by another process.',
    };

    dockerApi.listDockerContainers.mockResolvedValueOnce([cleanupItem, ambiguousItem, conflictDetail]);
    dockerApi.getDockerContainer
      .mockResolvedValueOnce(ambiguousItem)
      .mockResolvedValueOnce(conflictDetail);

    renderWithRealtime(<DockerContainersPanel />);

    // CleanupPending allows Retry Remove but disables Start/Stop/Restart
    const cleanRow = await screen.findByTestId('container-row-c-clean');
    expect(within(cleanRow).getByRole('button', { name: /Retry Remove/i })).toBeEnabled();
    expect(within(cleanRow).queryByRole('button', { name: /^Start$/i })).not.toBeInTheDocument();
    expect(within(cleanRow).queryByRole('button', { name: /^Stop$/i })).not.toBeInTheDocument();

    // Ownership Ambiguity disables ALL lifecycle controls including Remove
    const ambRow = screen.getByTestId('container-row-c-amb');
    expect(within(ambRow).queryByRole('button', { name: /Remove/i })).not.toBeInTheDocument();
    expect(within(ambRow).queryByRole('button', { name: /Start/i })).not.toBeInTheDocument();

    await userEvent.click(within(ambRow).getByRole('button', { name: 'Inspect' }));
    expect(await screen.findByTestId('container-ownership-ambiguity-banner')).toHaveTextContent(/Ownership Ambiguity/i);

    // START_PORT_CONFLICT + DaemonReachable === false shows both banners
    await userEvent.click(within(screen.getByTestId('container-row-c-conflict')).getByRole('button', { name: 'Inspect' }));
    expect(await screen.findByTestId('container-daemon-unreachable-banner')).toHaveTextContent(/Stale Persisted State/i);
    expect(screen.getByTestId('container-port-conflict-banner')).toHaveTextContent(/START_PORT_CONFLICT/i);
  });

  test('renders environment keys without values and loads Logs (tail, timestamps, truncated) and Stats with cleanup', async () => {
    jest.useFakeTimers();

    dockerApi.listDockerContainers.mockResolvedValueOnce([baseRunningContainer]);
    dockerApi.getDockerContainer.mockResolvedValueOnce(baseRunningContainer);
    dockerApi.getDockerContainerLogs
      .mockResolvedValueOnce({
        containerId: 'c1',
        status: 'Running',
        daemonReachable: true,
        lineCount: 2,
        truncated: true,
        lines: ['2026-12-14T06:00:01Z Server started', '2026-12-14T06:00:02Z Listening on 8080'],
        capturedAtUtc: '2026-12-14T06:00:03Z',
      })
      .mockResolvedValueOnce({
        containerId: 'c1',
        status: 'Running',
        daemonReachable: true,
        lineCount: 1,
        truncated: false,
        lines: ['Refreshed log line'],
        capturedAtUtc: '2026-12-14T06:00:10Z',
      });
    dockerApi.getDockerContainerStats
      .mockResolvedValueOnce({
        containerId: 'c1',
        status: 'Running',
        isRunning: true,
        daemonReachable: true,
        cpuPercent: 12.4,
        memoryUsageBytes: 67108864,
        memoryLimitBytes: 536870912,
        memoryPercent: 12.5,
        pidsCurrent: 8,
        pidsLimit: 128,
        networkRxBytes: 2048,
        networkTxBytes: 4096,
        blockReadBytes: 1024,
        blockWriteBytes: 512,
        capturedAtUtc: '2026-12-14T06:00:05Z',
      })
      .mockResolvedValueOnce({
        containerId: 'c1',
        status: 'Running',
        isRunning: true,
        daemonReachable: true,
        cpuPercent: 18.2,
        memoryUsageBytes: 67108864,
        memoryLimitBytes: 536870912,
        memoryPercent: 12.5,
        pidsCurrent: 9,
        pidsLimit: 128,
        networkRxBytes: 3000,
        networkTxBytes: 5000,
        blockReadBytes: 1024,
        blockWriteBytes: 512,
        capturedAtUtc: '2026-12-14T06:00:12Z',
      });

    const view = renderWithRealtime(<DockerContainersPanel statsPollIntervalMs={1000} logsPollIntervalMs={1000} />);
    await screen.findByTestId('container-row-c1');

    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    const overview = await screen.findByTestId('container-detail-overview');
    expect(overview).toHaveTextContent('API_SECRET');
    expect(overview).toHaveTextContent('NODE_ENV');
    expect(overview).toHaveTextContent('swiftdeploy-net-u-abc');

    // Switch to Logs tab
    fireEvent.click(screen.getByRole('tab', { name: /Logs/i }));
    await waitFor(() => {
      expect(dockerApi.getDockerContainerLogs).toHaveBeenCalledWith('c1', { tail: 100, timestamps: true });
    });
    expect(await screen.findByTestId('container-logs-truncated')).toBeInTheDocument();
    expect(screen.getByTestId('container-logs-output')).toHaveTextContent('Listening on 8080');

    // Update tail, uncheck timestamps, manual refresh
    const tailInput = screen.getByLabelText(/Tail Lines/i);
    fireEvent.change(tailInput, { target: { value: '50' } });
    fireEvent.click(screen.getByLabelText(/Include timestamps/i));
    const refreshLogsBtn = await screen.findByRole('button', { name: /Refresh Logs/i });
    fireEvent.click(refreshLogsBtn);
    await waitFor(() => {
      expect(dockerApi.getDockerContainerLogs).toHaveBeenCalledWith('c1', { tail: 50, timestamps: false });
    });

    // Switch to Stats tab and enable bounded one-shot auto-refresh
    fireEvent.click(screen.getByRole('tab', { name: /Statistics/i }));
    const statsGrid = await screen.findByTestId('container-stats-grid');
    expect(statsGrid).toHaveTextContent('12.4%');
    expect(statsGrid).toHaveTextContent('64.00 MB / 512.00 MB');
    expect(statsGrid).toHaveTextContent('8 / 128');

    fireEvent.click(screen.getByLabelText(/Auto-refresh one-shot stats/i));
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await waitFor(() => {
      expect(dockerApi.getDockerContainerStats).toHaveBeenCalledTimes(2);
    });

    // Logs never persisted to browser storage (only test jwtToken was set before test)
    expect(localStorage.getItem('jwtToken')).toBe('test-jwt-token');
    expect(localStorage.length).toBe(1);
    expect(sessionStorage.length).toBe(0);

    // Unmount stops stats timer cleanly
    const callsAtUnmount = dockerApi.getDockerContainerStats.mock.calls.length;
    view.unmount();
    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    expect(dockerApi.getDockerContainerStats).toHaveBeenCalledTimes(callsAtUnmount);
  });

  test('handles SignalR updates, deduplicates stale sequences, and reconciles via REST on critical events and reconnect', async () => {
    const startingContainer = {
      ...baseRunningContainer,
      status: 'Starting',
      healthStatus: 'Starting',
    };
    const runningReconciled = {
      ...baseRunningContainer,
      status: 'Running',
      healthStatus: 'Healthy',
      accessUrl: 'https://apps.example.com:10050',
    };

    dockerApi.listDockerContainers.mockResolvedValue([startingContainer]);
    dockerApi.getDockerContainer
      .mockResolvedValueOnce(startingContainer)
      .mockResolvedValue(runningReconciled);

    const view = renderWithRealtime(<DockerContainersPanel />);
    await screen.findByTestId('container-row-c1');

    const conn = getContainerConn();
    await waitFor(() => expect(conn.start).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    await waitFor(() => expect(conn.invoke).toHaveBeenCalledWith('SubscribeContainer', 'c1'));
    await screen.findByTestId('container-detail-overview');

    // ContainerHealthUpdated (seq 2)
    await act(async () => {
      conn.triggerServerEvent('ContainerHealthUpdated', {
        containerId: 'c1',
        status: 'Running',
        healthStatus: 'Healthy',
        isHealthOnly: true,
        sequence: 2,
        timestamp: '2026-12-14T06:01:00Z',
      });
    });
    expect(screen.getByTestId('container-row-c1')).toHaveTextContent('Health: Healthy');

    // Stale lower-sequence (seq 1) must be ignored
    await act(async () => {
      conn.triggerServerEvent('ContainerStatusUpdated', {
        containerId: 'c1',
        status: 'Failed',
        healthStatus: 'Unhealthy',
        isHealthOnly: false,
        sequence: 1,
        timestamp: '2026-12-14T06:01:00Z',
      });
    });
    expect(screen.getByTestId('container-row-c1')).not.toHaveTextContent('Failed');

    // Reconnect triggers authoritative REST reconciliation (gets AccessUrl)
    await act(async () => {
      await conn.triggerReconnected();
    });
    await waitFor(() => {
      expect(dockerApi.getDockerContainer).toHaveBeenCalledWith('c1', { refresh: true });
    });
    const detailOverview = screen.getByTestId('container-detail-overview');
    expect(
      await within(detailOverview).findByRole('link', { name: 'https://apps.example.com:10050' })
    ).toBeInTheDocument();

    // Critical event also reconciles via REST
    const priorGetCalls = dockerApi.getDockerContainer.mock.calls.length;
    await act(async () => {
      conn.triggerServerEvent('ContainerCritical', {
        containerId: 'c1',
        status: 'Removed',
        healthStatus: 'None',
        sequence: 5,
        timestamp: '2026-12-14T06:02:00Z',
      });
    });
    await waitFor(() => {
      expect(dockerApi.getDockerContainer.mock.calls.length).toBeGreaterThan(priorGetCalls);
    });

    // Unmount panel while provider stays active invokes UnsubscribeContainer
    view.rerender(<DockerRealtimeProvider>{null}</DockerRealtimeProvider>);
    await waitFor(() => {
      expect(conn.invoke).toHaveBeenCalledWith('UnsubscribeContainer', 'c1');
    });

    view.unmount();
    expect(conn.stop).toHaveBeenCalled();
  });
});
