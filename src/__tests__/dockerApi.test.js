import apiClient from '../api/apiClient';
import {
  getDockerHealth,
  getDockerSystemInfo,
  generateDockerConfig,
  validateDockerConfig,
  enqueueDockerBuild,
  listDockerBuilds,
  getDockerBuild,
  cancelDockerBuild,
  getDockerBuildImage,
  deployDockerContainer,
  listDockerContainers,
  getDockerContainer,
  startDockerContainer,
  stopDockerContainer,
  restartDockerContainer,
  removeDockerContainer,
  getDockerContainerLogs,
  getDockerContainerStats,
  normalizeDockerApiError,
  getPublicContainerUrl,
  formatContainerHostBinding,
  getApiOrigin,
  isDockerBuildTerminal,
  isDockerBuildCancellable,
  isDockerBuildDeployable,
  parseRepoFullName,
  isDockerContainerActive,
  canStartDockerContainer,
  canStopDockerContainer,
  canRestartDockerContainer,
  canRemoveDockerContainer,
} from '../api/docker';

jest.mock('../api/apiClient', () => ({
  __esModule: true,
  default: {
    defaults: { baseURL: 'http://localhost:5280/api' },
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

describe('docker.js API client', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  test('resolves API origin without trailing /api', () => {
    expect(getApiOrigin()).toBe('http://localhost:5280');
  });

  test('calls Phase 1/2A health, system info, config generate, and config validate endpoints', async () => {
    apiClient.get.mockResolvedValueOnce({ data: { isAvailable: true, status: 'Healthy' } });
    apiClient.get.mockResolvedValueOnce({ data: { isAvailable: true, cpuCount: 8 } });
    apiClient.post.mockResolvedValueOnce({ data: { success: true, dockerfile: 'FROM nginx:alpine' } });
    apiClient.post.mockResolvedValueOnce({ data: { isValid: true, errorCount: 0 } });

    const health = await getDockerHealth();
    const sys = await getDockerSystemInfo();
    const gen = await generateDockerConfig({ projectId: 'proj-1', owner: 'acme', repoName: 'web', branch: 'main' });
    const val = await validateDockerConfig({ dockerfile: 'FROM node:20', dockerignore: 'node_modules' });

    expect(health.status).toBe('Healthy');
    expect(sys.cpuCount).toBe(8);
    expect(gen.dockerfile).toBe('FROM nginx:alpine');
    expect(val.isValid).toBe(true);

    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/docker/health');
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/docker/system-info');
    expect(apiClient.post).toHaveBeenNthCalledWith(1, '/docker/config/generate', {
      owner: 'acme',
      repoName: 'web',
      forceRegenerate: false,
      projectId: 'proj-1',
      branch: 'main',
    });
    expect(apiClient.post).toHaveBeenNthCalledWith(2, '/docker/config/validate', {
      dockerfile: 'FROM node:20',
      dockerignore: 'node_modules',
    });
  });

  test('calls Phase 2C-2 build queue, list, detail, cancel, and image endpoints with projectId preserved', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { success: true, build: { buildId: 'b1' } } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, builds: [{ buildId: 'b1' }] } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, build: { buildId: 'b1', logTail: ['step 1'] } } });
    apiClient.post.mockResolvedValueOnce({ data: { success: true, cancellationApplied: true, build: { buildId: 'b1' } } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, image: { imageRecordId: 'img1', isDeployable: true } } });

    const enqueued = await enqueueDockerBuild({
      projectId: 'proj-1',
      owner: 'acme',
      repoName: 'web',
      dockerfileContent: 'FROM alpine',
      confirmWarnings: true,
    });
    const list = await listDockerBuilds({ projectId: 'proj-1', limit: 10 });
    const detail = await getDockerBuild('b1');
    const cancelled = await cancelDockerBuild('b1');
    const image = await getDockerBuildImage('b1');

    expect(enqueued.build.buildId).toBe('b1');
    expect(list).toHaveLength(1);
    expect(detail.logTail).toEqual(['step 1']);
    expect(cancelled.cancellationApplied).toBe(true);
    expect(image.isDeployable).toBe(true);

    expect(apiClient.post).toHaveBeenNthCalledWith(1, '/docker/builds', expect.objectContaining({
      projectId: 'proj-1',
      owner: 'acme',
      repoName: 'web',
      dockerfileContent: 'FROM alpine',
      confirmWarnings: true,
    }));
    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/docker/builds', { params: { limit: 10, projectId: 'proj-1' } });
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/docker/builds/b1');
    expect(apiClient.post).toHaveBeenNthCalledWith(2, '/docker/builds/b1/cancel');
    expect(apiClient.get).toHaveBeenNthCalledWith(3, '/docker/builds/b1/image');
  });

  test('calls Phase 3 container deploy/lifecycle/logs/stats without persisting env secrets', async () => {
    apiClient.post.mockResolvedValueOnce({ data: { success: true, container: { containerId: 'c1', status: 'Running' } } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, containers: [{ containerId: 'c1' }] } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, container: { containerId: 'c1', daemonReachable: true } } });
    apiClient.post.mockResolvedValueOnce({ data: { success: true, container: { containerId: 'c1', status: 'Running' } } });
    apiClient.post.mockResolvedValueOnce({ data: { success: true, container: { containerId: 'c1', status: 'Stopped' } } });
    apiClient.post.mockResolvedValueOnce({ data: { success: true, container: { containerId: 'c1', status: 'Running' } } });
    apiClient.delete.mockResolvedValueOnce({ data: { success: true, container: { containerId: 'c1', status: 'Removed' } } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, logs: { lineCount: 1, lines: ['ready'] } } });
    apiClient.get.mockResolvedValueOnce({ data: { success: true, stats: { isRunning: true, pidsCurrent: 4 } } });

    const deployed = await deployDockerContainer({
      buildId: 'b1',
      projectId: 'proj-1',
      containerPort: '8080',
      environment: { DB_SECRET: 'never-stored-value' },
      memoryLimitMb: 512,
      cpuLimit: 1.0,
      pidsLimit: 128,
      restartPolicy: 'no',
      autoStart: true,
    });
    const listed = await listDockerContainers({ projectId: 'proj-1', status: 'Running', limit: 50 });
    const detail = await getDockerContainer('c1', { refresh: true });
    await startDockerContainer('c1');
    await stopDockerContainer('c1');
    await restartDockerContainer('c1');
    const removed = await removeDockerContainer('c1');
    const logs = await getDockerContainerLogs('c1', { tail: 50, timestamps: true });
    const stats = await getDockerContainerStats('c1');

    expect(deployed.containerId).toBe('c1');
    expect(listed).toHaveLength(1);
    expect(detail.daemonReachable).toBe(true);
    expect(removed.status).toBe('Removed');
    expect(logs.lines).toEqual(['ready']);
    expect(stats.pidsCurrent).toBe(4);

    // Ensure environment secrets never enter localStorage or sessionStorage
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/docker/containers', {
      params: { limit: 50, projectId: 'proj-1', status: 'Running' },
    });
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/docker/containers/c1', { params: { refresh: true } });
    expect(apiClient.get).toHaveBeenNthCalledWith(3, '/docker/containers/c1/logs', { params: { tail: 50, timestamps: true } });
    expect(apiClient.get).toHaveBeenNthCalledWith(4, '/docker/containers/c1/stats');
    expect(apiClient.delete).toHaveBeenCalledWith('/docker/containers/c1');
  });

  test('normalizes backend error codes including 503 RUNTIME_NOT_READY and 409 START_PORT_CONFLICT', () => {
    const err503 = normalizeDockerApiError({
      response: {
        status: 503,
        data: { errorCode: 'RUNTIME_NOT_READY', message: 'Initializing...', runtimeState: 'Degraded' },
      },
    });
    expect(err503.status).toBe(503);
    expect(err503.errorCode).toBe('RUNTIME_NOT_READY');
    expect(err503.runtimeState).toBe('Degraded');
    expect(err503.isUnavailable).toBe(true);
    expect(err503.isRetryable).toBe(true);

    const err409 = normalizeDockerApiError({
      response: {
        status: 409,
        data: { errorCode: 'START_PORT_CONFLICT', message: 'Host port busy' },
      },
    });
    expect(err409.status).toBe(409);
    expect(err409.errorCode).toBe('START_PORT_CONFLICT');
    expect(err409.isConflict).toBe(true);
    expect(err409.isRetryable).toBe(false);
  });

  test('never fabricates public URL when AccessUrl is null', () => {
    expect(getPublicContainerUrl({ accessUrl: null, hostBindAddress: '127.0.0.1', publishedHostPort: 19200 })).toBeNull();
    expect(getPublicContainerUrl({ accessUrl: '   ' })).toBeNull();
    expect(getPublicContainerUrl({ accessUrl: 'https://apps.example.com:19200' })).toBe('https://apps.example.com:19200');
    expect(formatContainerHostBinding({ hostBindAddress: '127.0.0.1', publishedHostPort: 19200, containerPort: 8080 }))
      .toBe('127.0.0.1:19200 -> :8080');
  });

  test('evaluates terminal, cancellable, and deployable states defensively', () => {
    expect(isDockerBuildTerminal(null)).toBe(false);
    expect(isDockerBuildTerminal({})).toBe(false);
    expect(isDockerBuildTerminal({ status: 'Queued' })).toBe(false);
    expect(isDockerBuildTerminal({ status: 'Building' })).toBe(false);
    expect(isDockerBuildTerminal({ status: 'Succeeded' })).toBe(true);
    expect(isDockerBuildTerminal({ status: 'Failed' })).toBe(true);
    expect(isDockerBuildTerminal({ status: 'Cancelled' })).toBe(true);
    expect(isDockerBuildTerminal({ isTerminal: true, status: 'Custom' })).toBe(true);

    expect(isDockerBuildCancellable(null)).toBe(false);
    expect(isDockerBuildCancellable({ status: 'UnknownState' })).toBe(false);
    expect(isDockerBuildCancellable({ status: 'Queued', cancelRequested: false })).toBe(true);
    expect(isDockerBuildCancellable({ status: 'DownloadingContext' })).toBe(true);
    expect(isDockerBuildCancellable({ status: 'PackagingContext' })).toBe(true);
    expect(isDockerBuildCancellable({ status: 'Building', cancelRequested: false })).toBe(true);
    expect(isDockerBuildCancellable({ status: 'Building', cancelRequested: true })).toBe(false);
    expect(isDockerBuildCancellable({ status: 'Succeeded', cancelRequested: false })).toBe(false);

    expect(isDockerBuildDeployable(null)).toBe(false);
    expect(isDockerBuildDeployable({ status: 'Building', isDeployable: true })).toBe(false);
    expect(isDockerBuildDeployable({ status: 'Succeeded', isDeployable: null })).toBe(false);
    expect(isDockerBuildDeployable({ status: 'Succeeded', isDeployable: false })).toBe(false);
    expect(isDockerBuildDeployable({ status: 'Succeeded', isDeployable: true, isSimulated: true })).toBe(false);
    expect(isDockerBuildDeployable({ status: 'Succeeded', isDeployable: true, isSimulated: false })).toBe(true);
    expect(
      isDockerBuildDeployable(
        { status: 'Succeeded', isDeployable: false, isSimulated: false },
        { isDeployable: true, isSimulated: false }
      )
    ).toBe(true);
    expect(
      isDockerBuildDeployable(
        { status: 'Succeeded', isDeployable: true, isSimulated: false },
        { isDeployable: true, isSimulated: true }
      )
    ).toBe(false);
  });

  test('parses valid and malformed owner/repo full names safely', () => {
    expect(parseRepoFullName('octocat/hello-world')).toEqual({
      owner: 'octocat',
      repoName: 'hello-world',
      repoFullName: 'octocat/hello-world',
    });
    expect(parseRepoFullName('  acme_org/web.app-1  ')).toEqual({
      owner: 'acme_org',
      repoName: 'web.app-1',
      repoFullName: 'acme_org/web.app-1',
    });
    expect(parseRepoFullName(null)).toBeNull();
    expect(parseRepoFullName('')).toBeNull();
    expect(parseRepoFullName('noslash')).toBeNull();
    expect(parseRepoFullName('a/b/c')).toBeNull();
    expect(parseRepoFullName('../repo')).toBeNull();
    expect(parseRepoFullName('owner/.')).toBeNull();
    expect(parseRepoFullName('owner/bad repo')).toBeNull();
  });

  test('evaluates container active and lifecycle eligibility across all backend statuses, cleanupPending, conflicts, and malformed inputs', () => {
    // Missing / malformed / unknown fail closed
    for (const invalid of [null, undefined, {}, { status: '' }, { status: 'AlienState' }, 42]) {
      expect(isDockerContainerActive(invalid)).toBe(false);
      expect(canStartDockerContainer(invalid)).toBe(false);
      expect(canStopDockerContainer(invalid)).toBe(false);
      expect(canRestartDockerContainer(invalid)).toBe(false);
      expect(canRemoveDockerContainer(invalid)).toBe(false);
    }

    // Transient states block all unsafe lifecycle operations
    for (const status of ['Creating', 'Starting', 'Stopping', 'Restarting', 'Removing']) {
      const transient = { status, cleanupPending: false };
      expect(isDockerContainerActive(transient)).toBe(true);
      expect(canStartDockerContainer(transient)).toBe(false);
      expect(canStopDockerContainer(transient)).toBe(false);
      expect(canRestartDockerContainer(transient)).toBe(false);
      expect(canRemoveDockerContainer(transient)).toBe(false);
    }

    // Created
    const created = { status: 'Created', cleanupPending: false };
    expect(isDockerContainerActive(created)).toBe(true);
    expect(canStartDockerContainer(created)).toBe(true);
    expect(canStopDockerContainer(created)).toBe(false);
    expect(canRestartDockerContainer(created)).toBe(false);
    expect(canRemoveDockerContainer(created)).toBe(true);

    // Running
    const running = { status: 'Running', cleanupPending: false };
    expect(isDockerContainerActive(running)).toBe(true);
    expect(canStartDockerContainer(running)).toBe(false);
    expect(canStopDockerContainer(running)).toBe(true);
    expect(canRestartDockerContainer(running)).toBe(true);
    expect(canRemoveDockerContainer(running)).toBe(true);

    // Stopped (normal)
    const stopped = { status: 'Stopped', cleanupPending: false };
    expect(isDockerContainerActive(stopped)).toBe(true);
    expect(canStartDockerContainer(stopped)).toBe(true);
    expect(canStopDockerContainer(stopped)).toBe(false);
    expect(canRestartDockerContainer(stopped)).toBe(false);
    expect(canRemoveDockerContainer(stopped)).toBe(true);

    // Stopped with START_PORT_CONFLICT allows Start retry (once host port is freed) and Remove, blocks Restart/Stop
    const portConflict = { status: 'Stopped', cleanupPending: false, errorCode: 'START_PORT_CONFLICT' };
    expect(isDockerContainerActive(portConflict)).toBe(true);
    expect(canStartDockerContainer(portConflict)).toBe(true);
    expect(canStopDockerContainer(portConflict)).toBe(false);
    expect(canRestartDockerContainer(portConflict)).toBe(false);
    expect(canRemoveDockerContainer(portConflict)).toBe(true);

    // Failed without cleanupPending
    const failedClean = { status: 'Failed', cleanupPending: false };
    expect(isDockerContainerActive(failedClean)).toBe(false);
    expect(canStartDockerContainer(failedClean)).toBe(false);
    expect(canStopDockerContainer(failedClean)).toBe(false);
    expect(canRestartDockerContainer(failedClean)).toBe(false);
    expect(canRemoveDockerContainer(failedClean)).toBe(true);

    // Removed (terminal)
    const removed = { status: 'Removed', cleanupPending: false };
    expect(isDockerContainerActive(removed)).toBe(false);
    expect(canStartDockerContainer(removed)).toBe(false);
    expect(canStopDockerContainer(removed)).toBe(false);
    expect(canRestartDockerContainer(removed)).toBe(false);
    expect(canRemoveDockerContainer(removed)).toBe(false);

    // cleanupPending blocks start/stop/restart, keeps active=true, and allows Remove as cleanup retry
    for (const status of ['Failed', 'Removing', 'Starting', 'Stopped', 'Running']) {
      const pending = { status, cleanupPending: true };
      expect(isDockerContainerActive(pending)).toBe(true);
      expect(canStartDockerContainer(pending)).toBe(false);
      expect(canStopDockerContainer(pending)).toBe(false);
      expect(canRestartDockerContainer(pending)).toBe(false);
      expect(canRemoveDockerContainer(pending)).toBe(true);
    }

    // RECOVERY_OWNERSHIP_AMBIGUITY blocks ALL lifecycle operations including Remove (fail closed)
    const ambiguous = {
      status: 'Stopped',
      cleanupPending: true,
      errorCode: 'RECOVERY_OWNERSHIP_AMBIGUITY',
    };
    expect(isDockerContainerActive(ambiguous)).toBe(true);
    expect(canStartDockerContainer(ambiguous)).toBe(false);
    expect(canStopDockerContainer(ambiguous)).toBe(false);
    expect(canRestartDockerContainer(ambiguous)).toBe(false);
    expect(canRemoveDockerContainer(ambiguous)).toBe(false);
  });
});
