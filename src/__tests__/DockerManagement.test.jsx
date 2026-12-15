import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DockerManagement from '../Pages/DockerManagement';
import Dashboard from '../Pages/Dashboard';
import { NavigationBar } from '../Components/NavigationBar';
import { DockerRealtimeProvider } from '../Contexts/DockerRealtimeContext';
import * as dockerApi from '../api/docker';
import { getUserTokens } from '../api/auth';
import { getConnectedProviders } from '../api/databaseDeployments';
import * as deploymentsApi from '../api/deployments';
import * as projectsApi from '../api/projects';

const mockNavigate = jest.fn();
let mockPathname = '/docker';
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
    onreconnecting() {}
    onreconnected() {}
    onclose() {}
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

jest.mock('react-router-dom', () => ({
  __esModule: true,
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: mockPathname }),
}), { virtual: true });

jest.mock('../Contexts/AuthContext', () => ({
  useAuth: () => ({ currentUser: { id: 'u-1', name: 'Muskan' }, logout: jest.fn() }),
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
    getDockerHealth: jest.fn(),
    getDockerSystemInfo: jest.fn(),
    listDockerBuilds: jest.fn(),
    getDockerBuild: jest.fn(),
    generateDockerConfig: jest.fn(),
    validateDockerConfig: jest.fn(),
    enqueueDockerBuild: jest.fn(),
    cancelDockerBuild: jest.fn(),
    getDockerBuildImage: jest.fn(),
    deployDockerContainer: jest.fn(),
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

jest.mock('../api/auth', () => ({
  startGitHubLogin: jest.fn(),
  startNetlifyLogin: jest.fn(),
  getUserTokens: jest.fn(),
  disconnectPlatform: jest.fn(),
}));

jest.mock('../api/databaseDeployments', () => ({
  getConnectedProviders: jest.fn(),
}));

jest.mock('../api/deployments', () => ({
  getUserProjects: jest.fn(),
}));

jest.mock('../api/projects', () => ({
  getUserProjects: jest.fn(),
  getGitHubRepositories: jest.fn(),
}));

const sampleHealth = {
  isAvailable: true,
  isSimulation: false,
  status: 'Healthy',
  osType: 'linux',
  architecture: 'aarch64',
  serverVersion: '29.8.0',
  runningContainers: 1,
  totalContainers: 4,
  totalImages: 6,
};

const sampleSysInfo = {
  operatingSystem: 'Docker Desktop',
  cpuCount: 8,
  totalMemoryBytes: 8589934592,
  driver: 'overlay2',
};

describe('DockerManagement F3D, NavigationBar, and Dashboard integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreatedConnections.length = 0;
    mockPathname = '/docker';
    localStorage.clear();
    localStorage.setItem('jwtToken', 'test-jwt-token');
    localStorage.setItem('user', JSON.stringify({ id: 'u-1', name: 'Muskan', userType: 'GitHub' }));

    getUserTokens.mockResolvedValue({ hasGitHubToken: true, hasVercelToken: false });
    getConnectedProviders.mockResolvedValue({ neonConnected: false, railwayConnected: false });
    deploymentsApi.getUserProjects.mockResolvedValue({ projects: [] });
    projectsApi.getUserProjects.mockResolvedValue({ projects: [] });
    projectsApi.getGitHubRepositories.mockResolvedValue([
      { id: 10, name: 'api-app', full_name: 'acme/api-app', default_branch: 'main', owner: { login: 'acme' } },
    ]);

    dockerApi.getDockerHealth.mockResolvedValue(sampleHealth);
    dockerApi.getDockerSystemInfo.mockResolvedValue(sampleSysInfo);
    dockerApi.listDockerBuilds.mockResolvedValue([]);
    dockerApi.getDockerBuild.mockResolvedValue(null);
    dockerApi.getDockerBuildImage.mockResolvedValue(null);
    dockerApi.listDockerContainers.mockResolvedValue([]);
    dockerApi.getDockerContainer.mockResolvedValue(null);
    dockerApi.deployDockerContainer.mockResolvedValue(null);
    dockerApi.getDockerContainerLogs.mockResolvedValue(null);
    dockerApi.getDockerContainerStats.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
    localStorage.clear();
  });

  test('preserves Overview, renders real Containers workspace, opens/closes wizard, enqueues build cleanly, refreshes & selects build without duplicate SignalR connections', async () => {
    const existingBuild = {
      buildId: 'build-old-1',
      repoFullName: 'acme/existing',
      branch: 'main',
      status: 'Succeeded',
      phase: 'Completed',
      progressPercent: 100,
      isTerminal: true,
      isSimulated: false,
      isDeployable: true,
      createdAt: '2026-12-14T05:00:00Z',
    };
    const newlyEnqueuedBuild = {
      buildId: 'build-new-1',
      owner: 'acme',
      repoName: 'api-app',
      repoFullName: 'acme/api-app',
      branch: 'main',
      status: 'Queued',
      phase: 'Queued',
      progressPercent: 0,
      isTerminal: false,
      isSimulated: false,
      isDeployable: null,
      createdAt: '2026-12-14T06:00:00Z',
      logTail: ['Queued for build worker...'],
    };

    dockerApi.listDockerBuilds
      .mockResolvedValueOnce([existingBuild])
      .mockResolvedValue([newlyEnqueuedBuild, existingBuild]);
    dockerApi.getDockerBuild.mockResolvedValue(newlyEnqueuedBuild);
    dockerApi.generateDockerConfig.mockResolvedValueOnce({
      success: true,
      owner: 'acme',
      repoName: 'api-app',
      branch: 'main',
      detectedStack: { projectType: 'Node API', language: 'JavaScript', framework: 'Express' },
      dockerfile: 'FROM node:20-alpine\nUSER node\nCMD ["node", "index.js"]',
      dockerfilePath: 'Dockerfile',
      dockerfileExistsInRepo: false,
      dockerfileSource: 'DetectedTemplate',
      dockerignore: 'node_modules',
      dockerignoreExistsInRepo: false,
      dockerignoreSource: 'DetectedTemplate',
      exposedPort: 8080,
      baseImages: ['node:20-alpine'],
      notes: [],
      usedAiFallback: false,
      validation: {
        isValid: true,
        canProceedWithConfirmation: true,
        requiresUserConfirmation: true,
        errorCount: 0,
        warningCount: 0,
        errors: [],
        warnings: [],
        summary: 'Clean configuration.',
      },
    });
    dockerApi.enqueueDockerBuild.mockResolvedValueOnce({
      success: true,
      build: newlyEnqueuedBuild,
    });

    render(
      <DockerRealtimeProvider>
        <DockerManagement />
      </DockerRealtimeProvider>
    );

    // Overview works and preserves engine health + hub badges
    await waitFor(() => {
      expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Healthy');
    });
    expect(screen.getByTestId('docker-build-hub-badge')).toHaveTextContent('Build Hub: connected');
    expect(screen.getByTestId('docker-container-hub-badge')).toHaveTextContent('Container Hub: connected');

    // Overview refresh still calls getDockerHealth
    fireEvent.click(screen.getByRole('button', { name: /Refresh Engine/i }));
    await waitFor(() => {
      expect(dockerApi.getDockerHealth).toHaveBeenCalledTimes(2);
    });

    // Containers tab now renders real F4C workspace + DockerContainersPanel
    fireEvent.click(screen.getByRole('tab', { name: 'Containers' }));
    expect(screen.queryByTestId('docker-containers-placeholder')).not.toBeInTheDocument();
    expect(screen.getByTestId('docker-containers-workspace')).toBeInTheDocument();
    expect(await screen.findByTestId('docker-containers-panel')).toBeInTheDocument();
    expect(dockerApi.listDockerContainers).toHaveBeenCalledWith({ projectId: null, status: null, limit: 25 });

    // Builds & Images tab replaces old placeholder with real workspace + global DockerBuildsPanel
    fireEvent.click(screen.getByRole('tab', { name: 'Builds & Images' }));
    expect(screen.queryByTestId('docker-builds-placeholder')).not.toBeInTheDocument();
    expect(screen.getByTestId('docker-builds-workspace')).toBeInTheDocument();
    expect(await screen.findByTestId('build-row-build-old-1')).toBeInTheDocument();
    expect(dockerApi.listDockerBuilds).toHaveBeenCalledWith({ projectId: null, limit: 25 });

    // Open and close wizard cleanly
    await userEvent.click(screen.getByRole('button', { name: /New Docker Build/i }));
    expect(await screen.findByText('Docker Build Wizard')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Close Build Wizard/i }));
    expect(screen.queryByText('Docker Build Wizard')).not.toBeInTheDocument();

    // Reopen wizard and complete Step 1 -> Step 2 -> Enqueue
    await userEvent.click(screen.getByRole('button', { name: /New Docker Build/i }));
    const ghSelect = await screen.findByLabelText(/GitHub Repository/i);
    await waitFor(() => expect(screen.getByRole('option', { name: 'acme/api-app' })).toBeInTheDocument());
    await userEvent.selectOptions(ghSelect, 'acme/api-app');

    await userEvent.click(screen.getByRole('button', { name: /Generate Configuration/i }));
    await userEvent.click(await screen.findByLabelText(/I have reviewed the Dockerfile and any warnings/i));
    await userEvent.click(screen.getByRole('button', { name: /Enqueue Build/i }));

    // Wizard collapses, honest queued banner appears, list refreshes, and new build is auto-selected
    await waitFor(() => {
      expect(screen.queryByText('Docker Build Wizard')).not.toBeInTheDocument();
    });
    const alert = await screen.findByTestId('build-enqueued-alert');
    expect(alert).toHaveTextContent('build-new-1');
    expect(alert).toHaveTextContent(/not built or deployable yet/i);

    await waitFor(() => {
      expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(dockerApi.getDockerBuild).toHaveBeenCalledWith('build-new-1');
    });
    expect(await screen.findByTestId('build-detail-panel')).toHaveTextContent('build-new-1');
    expect(screen.getByTestId('build-live-console')).toHaveTextContent('Queued for build worker...');

    // Verify zero duplicate SignalR connections and single SubscribeBuild call for new build
    const buildConns = mockCreatedConnections.filter((c) => c.url.endsWith('/hubs/docker-builds'));
    const containerConns = mockCreatedConnections.filter((c) => c.url.endsWith('/hubs/docker-containers'));
    expect(buildConns).toHaveLength(1);
    expect(containerConns).toHaveLength(1);

    const subscribeCallsForNewBuild = buildConns[0].invoke.mock.calls.filter(
      ([method, arg]) => method === 'SubscribeBuild' && arg === 'build-new-1'
    );
    expect(subscribeCallsForNewBuild).toHaveLength(1);
  });

  test('does not create duplicate polling intervals across DockerManagement and DockerBuildsPanel', async () => {
    jest.useFakeTimers();

    dockerApi.listDockerBuilds.mockResolvedValue([
      {
        buildId: 'b-active',
        repoFullName: 'acme/app',
        branch: 'main',
        status: 'Building',
        phase: 'Running docker build',
        progressPercent: 35,
        isTerminal: false,
        isSimulated: false,
        createdAt: '2026-12-14T06:00:00Z',
      },
    ]);

    render(
      <DockerRealtimeProvider>
        <DockerManagement />
      </DockerRealtimeProvider>
    );

    await waitFor(() => expect(dockerApi.getDockerHealth).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Builds & Images' }));
    await screen.findByTestId('build-row-b-active');
    expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(1);

    // Advance one default poll period (5000ms); only ONE additional listDockerBuilds poll must fire.
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    await waitFor(() => {
      expect(dockerApi.listDockerBuilds).toHaveBeenCalledTimes(2);
    });
  });

  test('deploys verified build via DockerContainerDeployModal, closes modal, shows honest null-AccessUrl notice, and refreshes Containers tab without duplicate hub connections', async () => {
    const deployableBuild = {
      buildId: 'build-ready-1',
      owner: 'acme',
      repoName: 'web',
      repoFullName: 'acme/web',
      branch: 'main',
      status: 'Succeeded',
      phase: 'Completed',
      progressPercent: 100,
      isTerminal: true,
      isSimulated: false,
      isDeployable: true,
      dockerImageRecordId: 'img-ready-1',
      createdAt: '2026-12-14T06:00:00Z',
      logTail: ['Build finished cleanly.'],
    };
    const verifiedImg = {
      imageRecordId: 'img-ready-1',
      buildId: 'build-ready-1',
      dockerImageId: 'sha256:ready1',
      imageTag: 'swiftdeploy/acme-web:build-ready-1',
      displayTag: 'v1.0.0',
      sizeBytes: 2048000,
      architecture: 'arm64',
      os: 'linux',
      exposedPorts: [8080],
      isSimulated: false,
      isDeployable: true,
    };
    const deployedContainer = {
      containerId: 'ctr-new-1',
      buildId: 'build-ready-1',
      containerName: 'swiftdeploy-app-ctr-new-1',
      imageTag: 'swiftdeploy/acme-web:build-ready-1',
      status: 'Running',
      healthStatus: 'Healthy',
      hostBindAddress: '127.0.0.1',
      containerPort: 8080,
      publishedHostPort: 10080,
      accessUrl: null,
      memoryLimitMb: 512,
      cpuLimit: 0.5,
      pidsLimit: 128,
      restartPolicy: 'no',
      environmentKeys: [],
      createdAt: '2026-12-14T06:05:00Z',
      daemonReachable: true,
    };

    dockerApi.listDockerBuilds.mockResolvedValue([deployableBuild]);
    dockerApi.getDockerBuild.mockResolvedValue(deployableBuild);
    dockerApi.getDockerBuildImage.mockResolvedValue(verifiedImg);
    dockerApi.deployDockerContainer.mockResolvedValueOnce(deployedContainer);
    dockerApi.listDockerContainers.mockResolvedValue([deployedContainer]);
    dockerApi.getDockerContainer.mockResolvedValue(deployedContainer);

    render(
      <DockerRealtimeProvider>
        <DockerManagement />
      </DockerRealtimeProvider>
    );

    await waitFor(() => expect(dockerApi.getDockerHealth).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('tab', { name: 'Builds & Images' }));

    await screen.findByTestId('build-row-build-ready-1');
    await userEvent.click(screen.getByRole('button', { name: 'Inspect' }));

    const deployTrigger = await screen.findByRole('button', { name: /Deploy Container/i });
    await userEvent.click(deployTrigger);

    const modal = await screen.findByTestId('docker-container-deploy-modal');
    expect(modal).toBeInTheDocument();

    // Submit inside modal
    const submitBtn = screen.getAllByRole('button', { name: /Deploy Container/i }).find((btn) => modal.contains(btn));
    await userEvent.click(submitBtn);

    await waitFor(() => {
      expect(dockerApi.deployDockerContainer).toHaveBeenCalledWith(
        expect.objectContaining({ buildId: 'build-ready-1', containerPort: 8080 })
      );
    });

    // Modal closes and notice shows honest null-AccessUrl binding without claiming public URL
    await waitFor(() => {
      expect(screen.queryByTestId('docker-container-deploy-modal')).not.toBeInTheDocument();
    });
    const notice = await screen.findByTestId('container-deployed-alert');
    expect(notice).toHaveTextContent('swiftdeploy-app-ctr-new-1');
    expect(notice).toHaveTextContent(/No public URL configured \(127\.0\.0\.1:10080 -> :8080\)/i);

    // Jump to Containers tab -> displays refreshed container list and selects deployed container
    await userEvent.click(screen.getByRole('tab', { name: 'Containers' }));
    expect(await screen.findByTestId('container-row-ctr-new-1')).toBeInTheDocument();
    expect(await screen.findByTestId('container-detail-panel')).toHaveTextContent('swiftdeploy-app-ctr-new-1');

    expect(mockCreatedConnections.filter((c) => c.url.endsWith('/hubs/docker-builds'))).toHaveLength(1);
    expect(mockCreatedConnections.filter((c) => c.url.endsWith('/hubs/docker-containers'))).toHaveLength(1);
  });

  test('NavigationBar highlights Docker when on /docker and navigates to /docker on click', () => {
    mockPathname = '/dashboard';
    const { rerender } = render(<NavigationBar />);
    const dockerNav = screen.getByTitle('Docker');
    expect(dockerNav.className).not.toContain('active');

    fireEvent.click(dockerNav);
    expect(mockNavigate).toHaveBeenCalledWith('/docker');

    mockPathname = '/docker';
    rerender(<NavigationBar />);
    expect(screen.getByTitle('Docker').className).toContain('active');
  });

  test('Dashboard renders compact Docker Engine card and links to /docker without breaking existing quick actions', async () => {
    mockPathname = '/dashboard';
    render(<Dashboard />);

    await waitFor(() => {
      expect(screen.getByText('Quick Actions')).toBeInTheDocument();
      expect(screen.getByText('Connected Platforms')).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Healthy');
    });

    fireEvent.click(screen.getByRole('button', { name: /Open Docker Console/i }));
    expect(mockNavigate).toHaveBeenCalledWith('/docker');
  });

  test('renders sidebar alongside docker-main-content and full-width workspace classes in Builds & Images tab', async () => {
    dockerApi.listDockerBuilds.mockResolvedValueOnce([
      {
        buildId: 'b-layout',
        repoFullName: 'acme/layout-test',
        branch: 'main',
        status: 'Succeeded',
        phase: 'Completed',
        progressPercent: 100,
        isTerminal: true,
        isSimulated: false,
        isDeployable: true,
        createdAt: '2026-12-14T06:00:00Z',
      },
    ]);

    const { container } = render(
      <DockerRealtimeProvider>
        <DockerManagement />
      </DockerRealtimeProvider>
    );

    const pageEl = container.querySelector('.docker-page');
    const navEl = container.querySelector('.nav-bg');
    const mainEl = container.querySelector('.docker-main-content');
    expect(pageEl).toBeInTheDocument();
    expect(navEl).toBeInTheDocument();
    expect(mainEl).toBeInTheDocument();
    expect(pageEl).toContainElement(navEl);
    expect(pageEl).toContainElement(mainEl);

    fireEvent.click(screen.getByRole('tab', { name: 'Builds & Images' }));
    const workspace = screen.getByTestId('docker-builds-workspace');
    expect(workspace).toHaveClass('docker-workspace-stack');
    expect(mainEl).toContainElement(workspace);

    const tableWrapper = await screen.findByTestId('builds-table-responsive');
    expect(tableWrapper).toHaveClass('docker-table-responsive');
  });
});
