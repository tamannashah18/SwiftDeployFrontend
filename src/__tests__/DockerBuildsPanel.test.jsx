import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DockerRealtimeProvider } from '../Contexts/DockerRealtimeContext';
import DockerBuildsPanel from '../Components/docker/DockerBuildsPanel';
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
    listDockerBuilds: jest.fn(),
    getDockerBuild: jest.fn(),
    cancelDockerBuild: jest.fn(),
    getDockerBuildImage: jest.fn(),
  };
});

function getBuildConn() {
  return mockCreatedConnections.find((c) => c.url.endsWith('/hubs/docker-builds'));
}

function renderWithRealtime(ui) {
  return render(<DockerRealtimeProvider>{ui}</DockerRealtimeProvider>);
}

describe('DockerBuildsPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreatedConnections.length = 0;
    localStorage.clear();
    localStorage.setItem('jwtToken', 'test-jwt-token');
    dockerApi.listDockerBuilds.mockResolvedValue([]);
    dockerApi.getDockerBuild.mockResolvedValue(null);
    dockerApi.cancelDockerBuild.mockResolvedValue({ success: true, cancellationApplied: false });
    dockerApi.getDockerBuildImage.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('loads build history preserving projectId and limit, and renders unconfirmed Succeeded (isDeployable: null) safely', async () => {
    dockerApi.listDockerBuilds.mockResolvedValueOnce([
      {
        buildId: 'b-null',
        projectId: 'proj-42',
        owner: 'acme',
        repoName: 'web',
        repoFullName: 'acme/web',
        branch: 'main',
        status: 'Succeeded',
        phase: 'Completed',
        progressPercent: 100,
        isTerminal: true,
        isSimulated: false,
        isDeployable: null,
        createdAt: '2026-12-14T06:00:00Z',
      },
    ]);

    renderWithRealtime(<DockerBuildsPanel projectId="proj-42" limit={15} />);

    await waitFor(() => {
      expect(dockerApi.listDockerBuilds).toHaveBeenCalledWith({
        projectId: 'proj-42',
        limit: 15,
      });
    });

    const row = await screen.findByTestId('build-row-b-null');
    expect(row).toHaveTextContent('acme/web');
    expect(row).toHaveTextContent('Verification Pending');
    expect(row).not.toHaveTextContent(/^Deployable$/);
    // Single build hub + container hub created (never duplicates SignalR connections)
    expect(mockCreatedConnections.filter((c) => c.url.endsWith('/hubs/docker-builds'))).toHaveLength(1);
  });

  test('hydrates historical logTail before displaying live console, merges live logs without duplicates, and preserves sequence order', async () => {
    let resolveDetail;
    const pendingDetail = new Promise((resolve) => {
      resolveDetail = resolve;
    });

    dockerApi.listDockerBuilds.mockResolvedValue([
      {
        buildId: 'b1',
        owner: 'acme',
        repoName: 'api',
        repoFullName: 'acme/api',
        branch: 'main',
        status: 'Building',
        phase: 'Running docker build',
        progressPercent: 40,
        isTerminal: false,
        isSimulated: false,
        isDeployable: false,
        createdAt: '2026-12-14T06:00:00Z',
      },
    ]);
    dockerApi.getDockerBuild.mockImplementationOnce(() => pendingDetail);

    renderWithRealtime(<DockerBuildsPanel />);
    await screen.findByTestId('build-row-b1');

    const buildConn = getBuildConn();
    await waitFor(() => expect(buildConn.start).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));

    // Console must not render before REST historical logTail hydration finishes.
    expect(screen.getByTestId('build-detail-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('build-live-console')).not.toBeInTheDocument();
    await waitFor(() => expect(buildConn.invoke).toHaveBeenCalledWith('SubscribeBuild', 'b1'));

    await act(async () => {
      resolveDetail({
        buildId: 'b1',
        owner: 'acme',
        repoName: 'api',
        repoFullName: 'acme/api',
        branch: 'main',
        status: 'Building',
        phase: 'Running docker build',
        progressPercent: 50,
        isTerminal: false,
        cancelRequested: false,
        isSimulated: false,
        isDeployable: false,
        logTail: ['Step 1/3 : FROM node:20', 'Installing dependencies...'],
      });
    });

    const consoleEl = await screen.findByTestId('build-live-console');
    expect(consoleEl).toHaveTextContent('Step 1/3 : FROM node:20');
    expect(consoleEl).toHaveTextContent('Installing dependencies...');

    // Overlapping hydrated log entry (sequence 2) must not be duplicated.
    await act(async () => {
      buildConn.triggerServerEvent('BuildProgress', {
        buildId: 'b1',
        status: 'Building',
        phase: 'Step 1',
        progressPercent: 55,
        logLine: 'Installing dependencies...',
        sequence: 2,
        timestamp: '2026-12-14T06:00:01Z',
        isTerminal: false,
      });
    });
    expect(consoleEl.textContent.match(/Installing dependencies\.\.\./g)).toHaveLength(1);

    // Brand-new line (sequence 3) appends and updates progress/phase.
    await act(async () => {
      buildConn.triggerServerEvent('BuildProgress', {
        buildId: 'b1',
        status: 'Building',
        phase: 'Building bundle',
        progressPercent: 80,
        logLine: 'Step 2/3 : RUN npm run build',
        sequence: 3,
        timestamp: '2026-12-14T06:00:02Z',
        isTerminal: false,
      });
    });
    expect(consoleEl).toHaveTextContent('Step 2/3 : RUN npm run build');
    expect(screen.getByTestId('build-detail-panel')).toHaveTextContent('80%');
    expect(screen.getByTestId('build-detail-panel')).toHaveTextContent('Building bundle');

    // Stale lower-sequence event (sequence 1, same second) must NOT overwrite 80% or append stale log.
    await act(async () => {
      buildConn.triggerServerEvent('BuildStatusUpdated', {
        buildId: 'b1',
        status: 'Queued',
        phase: 'Queued',
        progressPercent: 5,
        logLine: 'Should be ignored',
        sequence: 1,
        timestamp: '2026-12-14T06:00:02Z',
        isTerminal: false,
      });
    });
    expect(screen.getByTestId('build-detail-panel')).toHaveTextContent('80%');
    expect(consoleEl).not.toHaveTextContent('Should be ignored');
  });

  test('handles BuildTerminal event by updating terminal state and retrieving verified image details', async () => {
    const activeBuild = {
      buildId: 'b2',
      owner: 'acme',
      repoName: 'api',
      repoFullName: 'acme/api',
      branch: 'main',
      status: 'Building',
      phase: 'Running docker build',
      progressPercent: 60,
      isTerminal: false,
      isSimulated: false,
      isDeployable: false,
      logTail: ['Building...'],
    };
    const succeededBuild = {
      ...activeBuild,
      status: 'Succeeded',
      phase: 'Completed',
      progressPercent: 100,
      isTerminal: true,
      isDeployable: true,
      dockerImageRecordId: 'img-rec-1',
    };

    dockerApi.listDockerBuilds
      .mockResolvedValueOnce([activeBuild])
      .mockResolvedValue([succeededBuild]);
    dockerApi.getDockerBuild
      .mockResolvedValueOnce(activeBuild)
      .mockResolvedValue(succeededBuild);
    dockerApi.getDockerBuildImage.mockResolvedValueOnce({
      imageRecordId: 'img-rec-1',
      buildId: 'b2',
      dockerImageId: 'sha256:abc',
      imageTag: 'swiftdeploy/acme-api:b2',
      displayTag: 'v1.2.3',
      sizeBytes: 52428800,
      architecture: 'arm64',
      os: 'linux',
      exposedPorts: [8080, 9090],
      isSimulated: false,
      isDeployable: true,
    });

    renderWithRealtime(<DockerBuildsPanel />);
    await screen.findByTestId('build-row-b2');

    const buildConn = getBuildConn();
    await waitFor(() => expect(buildConn.start).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    await screen.findByTestId('build-live-console');

    await act(async () => {
      buildConn.triggerServerEvent('BuildTerminal', {
        buildId: 'b2',
        status: 'Succeeded',
        phase: 'Completed',
        progressPercent: 100,
        logLine: 'Successfully built image.',
        sequence: 10,
        timestamp: '2026-12-14T06:01:00Z',
        isTerminal: true,
      });
    });

    const imageCard = await screen.findByTestId('verified-image-card');
    expect(imageCard).toHaveTextContent('v1.2.3');
    expect(imageCard).toHaveTextContent('50.00 MB');
    expect(imageCard).toHaveTextContent('linux / arm64');
    expect(imageCard).toHaveTextContent('8080, 9090');
    // F3C explicitly forbids container deploy buttons
    expect(screen.queryByRole('button', { name: /Deploy/i })).not.toBeInTheDocument();
  });

  test('handles queued cancellation immediately without waiting for BuildTerminal event', async () => {
    const queuedBuild = {
      buildId: 'b-queued',
      repoFullName: 'acme/web',
      branch: 'main',
      status: 'Queued',
      phase: 'Queued',
      progressPercent: 0,
      isTerminal: false,
      cancelRequested: false,
      isSimulated: false,
    };
    const cancelledBuild = {
      ...queuedBuild,
      status: 'Cancelled',
      phase: 'Cancelled',
      isTerminal: true,
      cancelRequested: true,
      isDeployable: false,
    };

    dockerApi.listDockerBuilds.mockResolvedValueOnce([queuedBuild]);
    dockerApi.cancelDockerBuild.mockResolvedValueOnce({
      success: true,
      cancellationApplied: true,
      alreadyTerminal: false,
      build: cancelledBuild,
    });

    renderWithRealtime(<DockerBuildsPanel />);
    const row = await screen.findByTestId('build-row-b-queued');

    await userEvent.click(within(row).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(dockerApi.cancelDockerBuild).toHaveBeenCalledWith('b-queued');
    });
    await waitFor(() => {
      expect(row).toHaveTextContent('Cancelled');
    });
    expect(within(row).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  test('displays active cancellation-in-progress separately from completed Cancelled and disables cancel once cancelRequested is true', async () => {
    const activeBuild = {
      buildId: 'b-active',
      repoFullName: 'acme/web',
      branch: 'main',
      status: 'Building',
      phase: 'Building image',
      progressPercent: 45,
      isTerminal: false,
      cancelRequested: false,
      isSimulated: false,
      logTail: ['Building...'],
    };
    const cancellingBuild = {
      ...activeBuild,
      cancelRequested: true,
      isTerminal: false,
    };

    dockerApi.listDockerBuilds.mockResolvedValueOnce([activeBuild]);
    dockerApi.getDockerBuild.mockResolvedValueOnce(activeBuild);
    dockerApi.cancelDockerBuild.mockResolvedValueOnce({
      success: true,
      cancellationApplied: true,
      alreadyTerminal: false,
      build: cancellingBuild,
    });

    renderWithRealtime(<DockerBuildsPanel />);
    await screen.findByTestId('build-row-b-active');

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    await screen.findByTestId('build-live-console');

    await userEvent.click(screen.getByRole('button', { name: /Cancel Build/i }));

    expect(await screen.findByTestId('build-cancelling-banner')).toHaveTextContent(/Cancellation in progress/i);
    expect(screen.getByTestId('build-row-b-active')).toHaveTextContent('Building (Cancelling...)');
    expect(screen.queryByRole('button', { name: /Cancel/i })).not.toBeInTheDocument();
  });

  test('reconciles via REST on SignalR reconnect and when reopening build details', async () => {
    const build = {
      buildId: 'b-reconcile',
      repoFullName: 'acme/api',
      branch: 'main',
      status: 'Building',
      phase: 'Packaging',
      progressPercent: 30,
      isTerminal: false,
      isSimulated: false,
      logTail: ['Packaging context...'],
    };

    dockerApi.listDockerBuilds.mockResolvedValue([build]);
    dockerApi.getDockerBuild
      .mockResolvedValueOnce(build)
      .mockResolvedValueOnce({
        ...build,
        progressPercent: 90,
        phase: 'Finalizing',
        logTail: ['Packaging context...', 'Recovered line after reconnect'],
      })
      .mockResolvedValueOnce({
        ...build,
        progressPercent: 100,
        status: 'Succeeded',
        isTerminal: true,
        isDeployable: true,
        logTail: ['Packaging context...', 'Recovered line after reconnect', 'Done'],
      });
    dockerApi.getDockerBuildImage.mockResolvedValue(null);

    renderWithRealtime(<DockerBuildsPanel />);
    await screen.findByTestId('build-row-b-reconcile');

    const buildConn = getBuildConn();
    await waitFor(() => expect(buildConn.start).toHaveBeenCalled());

    // Open details (call 1)
    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    await screen.findByTestId('build-live-console');
    expect(dockerApi.getDockerBuild).toHaveBeenCalledTimes(1);

    // SignalR reconnect -> REST reconciliation (call 2)
    await act(async () => {
      await buildConn.triggerReconnected();
    });
    await waitFor(() => {
      expect(dockerApi.getDockerBuild).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByTestId('build-live-console')).toHaveTextContent('Recovered line after reconnect');

    // Close and reopen details -> fresh REST reconciliation (call 3)
    await userEvent.click(screen.getByRole('button', { name: /Close Details/i }));
    expect(screen.queryByTestId('build-detail-panel')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));
    await waitFor(() => {
      expect(dockerApi.getDockerBuild).toHaveBeenCalledTimes(3);
    });
    expect(await screen.findByTestId('build-live-console')).toHaveTextContent('Done');
  });

  test('starts bounded polling while builds are non-terminal even when SignalR is disconnected, stops when all builds are terminal, and cleans up on unmount', async () => {
    jest.useFakeTimers();

    const runningBuild = {
      buildId: 'b-poll',
      repoFullName: 'acme/app',
      branch: 'main',
      status: 'Building',
      phase: 'Building',
      progressPercent: 25,
      isTerminal: false,
      isSimulated: false,
    };
    const finishedBuild = {
      ...runningBuild,
      status: 'Succeeded',
      phase: 'Completed',
      progressPercent: 100,
      isTerminal: true,
      isDeployable: true,
    };

    dockerApi.listDockerBuilds
      .mockResolvedValueOnce([runningBuild])
      .mockResolvedValueOnce([runningBuild])
      .mockResolvedValue([finishedBuild]);

    const view = renderWithRealtime(<DockerBuildsPanel pollIntervalMs={1000} />);

    await screen.findByTestId('build-row-b-poll');
    const buildConn = getBuildConn();
    // Simulate disconnected hub; REST polling continues reconciling
    await act(async () => {
      if (buildConn.oncloseCb) buildConn.oncloseCb();
    });
    expect(screen.getByTestId('builds-hub-status')).toHaveTextContent('REST Polling Mode');
    expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(1);

    // First tick -> still running (call 2)
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await waitFor(() => expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(2));

    // Second tick -> transitions to terminal Succeeded (call 3)
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    await waitFor(() => expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(3));
    expect(await screen.findByTestId('build-row-b-poll')).toHaveTextContent('Succeeded');

    // Further timer ticks must NOT poll once all visible builds are terminal
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(3);

    view.unmount();
    expect(buildConn.stop).toHaveBeenCalled();
  });

  test('keeps simulated builds explicitly non-deployable and unsubscribes detail group on unmount', async () => {
    const simulatedBuild = {
      buildId: 'b-sim',
      repoFullName: 'acme/sim',
      branch: 'main',
      status: 'Succeeded',
      phase: 'Simulated Completed',
      progressPercent: 100,
      isTerminal: true,
      isSimulated: true,
      isDeployable: false,
      logTail: ['Simulated build step complete.'],
    };

    dockerApi.listDockerBuilds.mockResolvedValueOnce([simulatedBuild]);
    dockerApi.getDockerBuild.mockResolvedValueOnce(simulatedBuild);

    const view = renderWithRealtime(<DockerBuildsPanel />);
    await screen.findByTestId('build-row-b-sim');
    const buildConn = getBuildConn();
    await waitFor(() => expect(buildConn.start).toHaveBeenCalled());

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));

    expect(await screen.findByTestId('build-simulated-banner')).toHaveTextContent(/Non-deployable/i);
    expect(dockerApi.getDockerBuildImage).not.toHaveBeenCalled();
    expect(screen.queryByTestId('verified-image-card')).not.toBeInTheDocument();
    expect(buildConn.invoke).toHaveBeenCalledWith('SubscribeBuild', 'b-sim');

    // Unmount DockerBuildsPanel while DockerRealtimeProvider stays mounted (mirrors page navigation)
    view.rerender(<DockerRealtimeProvider>{null}</DockerRealtimeProvider>);
    await waitFor(() => {
      expect(buildConn.invoke).toHaveBeenCalledWith('UnsubscribeBuild', 'b-sim');
    });

    view.unmount();
    expect(buildConn.stop).toHaveBeenCalled();
  });

  test('displays empty and error states cleanly, supports manual refresh, and cancels polling timers on unmount', async () => {
    jest.useFakeTimers();

    dockerApi.listDockerBuilds
      .mockRejectedValueOnce({ status: 500, message: 'Temporary Atlas read error' })
      .mockResolvedValueOnce([]);

    const { rerender, unmount } = renderWithRealtime(<DockerBuildsPanel pollIntervalMs={1000} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Temporary Atlas read error');

    await userEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    expect(await screen.findByTestId('builds-empty')).toHaveTextContent('No Docker builds found');

    // Now render an active build, unmount panel before next timer tick, and confirm polling stops.
    dockerApi.listDockerBuilds.mockResolvedValueOnce([
      {
        buildId: 'b-timer',
        repoFullName: 'acme/timer',
        branch: 'main',
        status: 'Queued',
        phase: 'Queued',
        progressPercent: 0,
        isTerminal: false,
      },
    ]);
    rerender(
      <DockerRealtimeProvider>
        <DockerBuildsPanel key="reloaded" pollIntervalMs={1000} />
      </DockerRealtimeProvider>
    );
    await screen.findByTestId('build-row-b-timer');
    const callsBeforeUnmount = dockerApi.listDockerBuilds.mock.calls.length;

    rerender(<DockerRealtimeProvider>{null}</DockerRealtimeProvider>);
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(callsBeforeUnmount);
    unmount();
  });

  test('shows Deploy Container in DockerBuildsPanel only when verified non-simulated build & image pass eligibility and invokes onDeployBuild once', async () => {
    const onDeployBuild = jest.fn();
    const readyBuild = {
      buildId: 'b-deployable',
      repoFullName: 'acme/web',
      branch: 'main',
      status: 'Succeeded',
      phase: 'Completed',
      progressPercent: 100,
      isTerminal: true,
      isSimulated: false,
      isDeployable: true,
      dockerImageRecordId: 'img-10',
      logTail: ['Image verified.'],
    };
    const verifiedImg = {
      imageRecordId: 'img-10',
      buildId: 'b-deployable',
      imageTag: 'swiftdeploy/acme-web:b-deployable',
      displayTag: 'v2.0.0',
      sizeBytes: 1048576,
      architecture: 'arm64',
      os: 'linux',
      exposedPorts: [8080],
      isSimulated: false,
      isDeployable: true,
    };

    dockerApi.listDockerBuilds.mockResolvedValueOnce([readyBuild]);
    dockerApi.getDockerBuild.mockResolvedValue(readyBuild);
    dockerApi.getDockerBuildImage.mockResolvedValueOnce(verifiedImg);

    renderWithRealtime(<DockerBuildsPanel onDeployBuild={onDeployBuild} />);
    await screen.findByTestId('build-row-b-deployable');

    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));

    const deployBtn = await screen.findByRole('button', { name: /Deploy Container/i });
    await userEvent.click(deployBtn);
    expect(onDeployBuild).toHaveBeenCalledWith(readyBuild, verifiedImg);

    // Simulated or unconfirmed builds must never expose Deploy Container even when onDeployBuild is provided
    dockerApi.getDockerBuildImage.mockResolvedValueOnce({
      ...verifiedImg,
      buildId: 'b-null',
      isDeployable: null,
    });
    const nullBuild = {
      ...readyBuild,
      buildId: 'b-null',
      isDeployable: null,
      dockerImageRecordId: 'img-11',
    };
    dockerApi.listDockerBuilds.mockResolvedValueOnce([nullBuild]);
    dockerApi.getDockerBuild.mockResolvedValueOnce(nullBuild);

    renderWithRealtime(<DockerBuildsPanel onDeployBuild={onDeployBuild} />);
    const nullRow = await screen.findByTestId('build-row-b-null');
    await userEvent.click(within(nullRow).getByRole('button', { name: 'Inspect' }));
    await screen.findByTestId('verified-image-card');
    expect(screen.queryAllByRole('button', { name: /Deploy Container/i })).toHaveLength(1);
  });

  test('renders responsive build table classes for horizontal scroll and column alignment without layout overflow', async () => {
    dockerApi.listDockerBuilds.mockResolvedValueOnce([
      {
        buildId: 'b-long',
        repoFullName: 'very-long-organization-name/very-long-application-repository-name',
        branch: 'feature/long-branch-name',
        canonicalImageTag: 'swiftdeploy-user-693ff9-build-694000-very-long-tag-identifier:latest',
        status: 'Failed',
        phase: 'Build failed',
        progressPercent: 5,
        isTerminal: true,
        isSimulated: false,
        isDeployable: false,
        createdAt: '2026-12-14T06:00:00Z',
      },
    ]);

    renderWithRealtime(<DockerBuildsPanel />);

    const wrapper = await screen.findByTestId('builds-table-responsive');
    expect(wrapper).toHaveClass('docker-table-responsive');

    const table = within(wrapper).getByRole('table');
    expect(table).toHaveClass('docker-builds-table');
    expect(screen.getByRole('columnheader', { name: /Repository \/ Branch/i })).toHaveClass('docker-col-repo');
    expect(screen.getByRole('columnheader', { name: /Status & Progress/i })).toHaveClass('docker-col-status');
    expect(screen.getByRole('columnheader', { name: /Image \/ Deployability/i })).toHaveClass('docker-col-image');
    expect(screen.getByRole('columnheader', { name: /Created/i })).toHaveClass('docker-col-created');
    expect(screen.getByRole('columnheader', { name: /Actions/i })).toHaveClass('docker-col-actions');
  });

  test('manages Inspecting state per build, prevents duplicate requests, resets on failure, allows retry, and stays isolated across rows', async () => {
    let rejectFirstInspect;
    let resolveSecondBuildInspect;

    const failedBuild = {
      buildId: 'b-fail',
      repoFullName: 'acme/broken-app',
      branch: 'main',
      status: 'Failed',
      phase: 'Building context',
      progressPercent: 5,
      isTerminal: true,
      isSimulated: false,
      isDeployable: false,
      errorCode: 'BUILD_FAILED',
      errorMessage: 'Dockerfile failed at RUN step.',
      logTail: ['Step 1 failed'],
      createdAt: '2026-12-14T06:00:00Z',
    };
    const otherBuild = {
      buildId: 'b-other',
      repoFullName: 'acme/healthy-app',
      branch: 'main',
      status: 'Succeeded',
      phase: 'Completed',
      progressPercent: 100,
      isTerminal: true,
      isSimulated: false,
      isDeployable: false,
      logTail: ['Build succeeded'],
      createdAt: '2026-12-14T05:55:00Z',
    };

    dockerApi.listDockerBuilds.mockResolvedValueOnce([failedBuild, otherBuild]);
    dockerApi.getDockerBuild
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectFirstInspect = reject;
          })
      )
      .mockResolvedValueOnce(failedBuild)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondBuildInspect = resolve;
          })
      );

    renderWithRealtime(<DockerBuildsPanel />);

    const failRow = await screen.findByTestId('build-row-b-fail');
    const otherRow = screen.getByTestId('build-row-b-other');

    // Click Inspect on b-fail -> shows Inspecting... & disables only b-fail; b-other remains Inspect & enabled
    await userEvent.click(within(failRow).getByRole('button', { name: 'Inspect' }));

    const inspectingBtn = await within(failRow).findByRole('button', { name: 'Inspecting...' });
    expect(inspectingBtn).toBeDisabled();
    expect(within(otherRow).getByRole('button', { name: 'Inspect' })).toBeEnabled();
    expect(dockerApi.getDockerBuild).toHaveBeenCalledTimes(1);

    // Clicking disabled Inspecting... button cannot trigger a duplicate request
    await userEvent.click(inspectingBtn);
    expect(dockerApi.getDockerBuild).toHaveBeenCalledTimes(1);

    // First inspect fails -> resets Inspecting... back to Retry Inspect, hides infinite spinner, and shows Retry Inspection
    await act(async () => {
      rejectFirstInspect({ status: 500, message: 'Failed loading build detail.' });
    });

    const retryRowBtn = await within(failRow).findByRole('button', { name: 'Retry Inspect' });
    expect(retryRowBtn).toBeEnabled();
    expect(within(otherRow).getByRole('button', { name: 'Inspect' })).toBeEnabled();
    expect(screen.getByTestId('build-detail-error')).toHaveTextContent('Failed loading build detail.');
    expect(screen.queryByTestId('build-detail-loading')).not.toBeInTheDocument();

    // Retry from row button -> calls getDockerBuild again even though selectedBuildId is still b-fail
    await userEvent.click(retryRowBtn);
    await waitFor(() => {
      expect(dockerApi.getDockerBuild).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByTestId('build-error-banner')).toHaveTextContent('BUILD_FAILED');
    expect(await within(failRow).findByRole('button', { name: 'Viewing' })).toBeEnabled();

    // Switching to inspect b-other while b-other is pending keeps b-fail as Inspect and only marks b-other Inspecting...
    await userEvent.click(within(otherRow).getByRole('button', { name: 'Inspect' }));
    expect(await within(otherRow).findByRole('button', { name: 'Inspecting...' })).toBeDisabled();
    expect(within(failRow).getByRole('button', { name: 'Inspect' })).toBeEnabled();

    await act(async () => {
      resolveSecondBuildInspect(otherBuild);
    });
    expect(await within(otherRow).findByRole('button', { name: 'Viewing' })).toBeEnabled();
  });
});
