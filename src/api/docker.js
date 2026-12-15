import apiClient from './apiClient';

const DEFAULT_API_ORIGIN = 'http://localhost:5280';

/**
 * Returns the backend HTTP origin (without trailing `/api`) for SignalR hub URLs.
 */
export function getApiOrigin() {
  const envBase = process.env.REACT_APP_API_BASE_URL;
  if (envBase && envBase.trim()) {
    return envBase.trim().replace(/\/api\/?$/i, '').replace(/\/+$/, '');
  }

  const clientBase = apiClient?.defaults?.baseURL;
  if (typeof clientBase === 'string' && clientBase.trim()) {
    return clientBase.trim().replace(/\/api\/?$/i, '').replace(/\/+$/, '');
  }

  return DEFAULT_API_ORIGIN;
}

/**
 * Normalizes backend REST errors from DockerController, DockerBuildsController,
 * and DockerContainersController into a safe, predictable Error instance.
 */
export function normalizeDockerApiError(error, fallbackMessage = 'Docker request failed.') {
  if (error && typeof error === 'object' && error.isDockerApiError) {
    return error;
  }

  const status = error?.response?.status ?? error?.status ?? 0;
  const data = error?.response?.data;

  let message = fallbackMessage;
  if (data && typeof data === 'object') {
    if (data.errors && typeof data.errors === 'object') {
      const parts = Object.entries(data.errors).map(([field, msgs]) =>
        `${field}: ${Array.isArray(msgs) ? msgs.join(', ') : String(msgs)}`
      );
      if (parts.length > 0) {
        message = parts.join('; ');
      }
    } else if (typeof data.message === 'string' && data.message.trim()) {
      message = data.message.trim();
    } else if (typeof data.Message === 'string' && data.Message.trim()) {
      message = data.Message.trim();
    } else if (typeof data.title === 'string' && data.title.trim()) {
      message = data.title.trim();
    }
  } else if (typeof data === 'string' && data.trim()) {
    message = data.trim();
  } else if (typeof error?.message === 'string' && error.message.trim()) {
    message = error.message.trim();
  }

  const defaultCode =
    status === 401 ? 'UNAUTHORIZED' :
    status === 403 ? 'FORBIDDEN' :
    status === 404 ? 'NOT_FOUND' :
    status === 409 ? 'CONFLICT' :
    status === 429 ? 'RATE_OR_QUOTA_LIMITED' :
    status === 503 ? 'SERVICE_UNAVAILABLE' :
    status === 0 ? 'NETWORK_ERROR' :
    'DOCKER_API_ERROR';

  const errorCode =
    (typeof data?.errorCode === 'string' && data.errorCode.trim()) ||
    (typeof data?.ErrorCode === 'string' && data.ErrorCode.trim()) ||
    defaultCode;

  const normalized = new Error(message);
  normalized.isDockerApiError = true;
  normalized.status = status;
  normalized.errorCode = errorCode;
  normalized.runtimeState = typeof data?.runtimeState === 'string' ? data.runtimeState : null;
  normalized.isUnauthorized = status === 401;
  normalized.isNotFound = status === 404;
  normalized.isConflict = status === 409;
  normalized.isRateLimited = status === 429;
  normalized.isUnavailable = status === 503;
  normalized.isRetryable = status === 429 || status === 503 || status === 0;
  return normalized;
}

// ============================================================================
// Engine Health & Dockerfile Configuration (Phase 1 / 2A)
// ============================================================================

export async function getDockerHealth() {
  try {
    const response = await apiClient.get('/docker/health');
    return response.data;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to check Docker Engine health.');
  }
}

export async function getDockerSystemInfo() {
  try {
    const response = await apiClient.get('/docker/system-info');
    return response.data;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to fetch Docker Engine system info.');
  }
}

export async function generateDockerConfig({
  projectId = null,
  owner,
  repoName,
  branch = null,
  dockerfilePath = null,
  forceRegenerate = false,
}) {
  try {
    const payload = {
      owner,
      repoName,
      forceRegenerate: Boolean(forceRegenerate),
    };
    if (projectId) payload.projectId = projectId;
    if (branch) payload.branch = branch;
    if (dockerfilePath) payload.dockerfilePath = dockerfilePath;

    const response = await apiClient.post('/docker/config/generate', payload);
    return response.data;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to generate Docker configuration.');
  }
}

export async function validateDockerConfig({ dockerfile, dockerignore = null }) {
  try {
    const payload = { dockerfile };
    if (dockerignore !== null && dockerignore !== undefined) {
      payload.dockerignore = dockerignore;
    }

    const response = await apiClient.post('/docker/config/validate', payload);
    return response.data;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to validate Dockerfile configuration.');
  }
}

// ============================================================================
// Docker Image Builds (Phase 2C-2)
// ============================================================================

export async function enqueueDockerBuild({
  projectId = null,
  owner,
  repoName,
  branch = null,
  dockerfilePath = 'Dockerfile',
  dockerfileContent,
  dockerignoreContent = null,
  confirmWarnings = false,
  displayTag = null,
  noCache = false,
  pull = false,
}) {
  try {
    const payload = {
      owner,
      repoName,
      dockerfilePath: dockerfilePath || 'Dockerfile',
      dockerfileContent,
      confirmWarnings: Boolean(confirmWarnings),
      noCache: Boolean(noCache),
      pull: Boolean(pull),
    };
    if (projectId) payload.projectId = projectId;
    if (branch) payload.branch = branch;
    if (dockerignoreContent !== null && dockerignoreContent !== undefined) {
      payload.dockerignoreContent = dockerignoreContent;
    }
    if (displayTag) payload.displayTag = displayTag;

    const response = await apiClient.post('/docker/builds', payload);
    return response.data;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to enqueue Docker build.');
  }
}

export async function listDockerBuilds({ projectId = null, limit = 25 } = {}) {
  try {
    const params = { limit };
    if (projectId) params.projectId = projectId;

    const response = await apiClient.get('/docker/builds', { params });
    return Array.isArray(response.data?.builds) ? response.data.builds : [];
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to list Docker builds.');
  }
}

export async function getDockerBuild(buildId) {
  try {
    const response = await apiClient.get(`/docker/builds/${encodeURIComponent(buildId)}`);
    return response.data?.build ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to load Docker build details.');
  }
}

export async function cancelDockerBuild(buildId) {
  try {
    const response = await apiClient.post(`/docker/builds/${encodeURIComponent(buildId)}/cancel`);
    return response.data;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to cancel Docker build.');
  }
}

export async function getDockerBuildImage(buildId) {
  try {
    const response = await apiClient.get(`/docker/builds/${encodeURIComponent(buildId)}/image`);
    return response.data?.image ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to retrieve verified Docker image metadata.');
  }
}

// ============================================================================
// Application Containers & Monitoring (Phase 3 Stages 1-3)
// ============================================================================

/**
 * Deploys a hardened application container from a verified Phase 2 build.
 * Environment values are sent transiently and never persisted in browser storage or logs.
 */
export async function deployDockerContainer({
  buildId,
  projectId = null,
  containerPort = null,
  environment = null,
  memoryLimitMb = null,
  cpuLimit = null,
  pidsLimit = null,
  restartPolicy = null,
  autoStart = true,
}) {
  try {
    const payload = {
      buildId,
      autoStart: autoStart !== false,
    };
    if (projectId) payload.projectId = projectId;
    if (containerPort !== null && containerPort !== undefined && containerPort !== '') {
      payload.containerPort = Number(containerPort);
    }
    if (environment && typeof environment === 'object' && Object.keys(environment).length > 0) {
      payload.environment = { ...environment };
    }
    if (memoryLimitMb !== null && memoryLimitMb !== undefined && memoryLimitMb !== '') {
      payload.memoryLimitMb = Number(memoryLimitMb);
    }
    if (cpuLimit !== null && cpuLimit !== undefined && cpuLimit !== '') {
      payload.cpuLimit = Number(cpuLimit);
    }
    if (pidsLimit !== null && pidsLimit !== undefined && pidsLimit !== '') {
      payload.pidsLimit = Number(pidsLimit);
    }
    if (restartPolicy) {
      payload.restartPolicy = restartPolicy;
    }

    const response = await apiClient.post('/docker/containers', payload);
    return response.data?.container ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to deploy Docker container.');
  }
}

export async function listDockerContainers({ projectId = null, status = null, limit = 25 } = {}) {
  try {
    const params = { limit };
    if (projectId) params.projectId = projectId;
    if (status) params.status = status;

    const response = await apiClient.get('/docker/containers', { params });
    return Array.isArray(response.data?.containers) ? response.data.containers : [];
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to list Docker containers.');
  }
}

export async function getDockerContainer(containerId, { refresh = true } = {}) {
  try {
    const response = await apiClient.get(`/docker/containers/${encodeURIComponent(containerId)}`, {
      params: { refresh: Boolean(refresh) },
    });
    return response.data?.container ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to load Docker container status.');
  }
}

export async function startDockerContainer(containerId) {
  try {
    const response = await apiClient.post(`/docker/containers/${encodeURIComponent(containerId)}/start`);
    return response.data?.container ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to start Docker container.');
  }
}

export async function stopDockerContainer(containerId) {
  try {
    const response = await apiClient.post(`/docker/containers/${encodeURIComponent(containerId)}/stop`);
    return response.data?.container ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to stop Docker container.');
  }
}

export async function restartDockerContainer(containerId) {
  try {
    const response = await apiClient.post(`/docker/containers/${encodeURIComponent(containerId)}/restart`);
    return response.data?.container ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to restart Docker container.');
  }
}

export async function removeDockerContainer(containerId) {
  try {
    const response = await apiClient.delete(`/docker/containers/${encodeURIComponent(containerId)}`);
    return response.data?.container ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to remove Docker container.');
  }
}

export async function getDockerContainerLogs(
  containerId,
  { tail = 100, since = null, timestamps = true } = {}
) {
  try {
    const params = {
      tail,
      timestamps: Boolean(timestamps),
    };
    if (since) params.since = since;

    const response = await apiClient.get(`/docker/containers/${encodeURIComponent(containerId)}/logs`, {
      params,
    });
    return response.data?.logs ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to retrieve Docker container logs.');
  }
}

export async function getDockerContainerStats(containerId) {
  try {
    const response = await apiClient.get(`/docker/containers/${encodeURIComponent(containerId)}/stats`);
    return response.data?.stats ?? null;
  } catch (error) {
    throw normalizeDockerApiError(error, 'Failed to retrieve Docker container statistics.');
  }
}

// ============================================================================
// Safe Display Helpers
// ============================================================================

/**
 * Returns the backend-provided public access URL only when explicitly present.
 * Never fabricates localhost/public URLs when AccessUrl is null.
 */
export function getPublicContainerUrl(container) {
  if (!container || typeof container.accessUrl !== 'string' || !container.accessUrl.trim()) {
    return null;
  }
  return container.accessUrl.trim();
}

/**
 * Formats non-clickable local engine host-binding metadata for diagnostics only.
 */
export function formatContainerHostBinding(container) {
  if (!container || !container.publishedHostPort) {
    return 'Not published';
  }
  const bindIp = container.hostBindAddress || '127.0.0.1';
  const targetPort = container.containerPort ? ` -> :${container.containerPort}` : '';
  return `${bindIp}:${container.publishedHostPort}${targetPort}`;
}

const TERMINAL_BUILD_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);
const CANCELLABLE_BUILD_STATUSES = new Set([
  'queued',
  'downloadingcontext',
  'packagingcontext',
  'building',
]);
const REPO_SEGMENT_REGEX = /^[a-zA-Z0-9_.-]+$/;

/**
 * Returns true if the Docker build record is in a terminal lifecycle state.
 */
export function isDockerBuildTerminal(build) {
  if (!build || typeof build !== 'object') {
    return false;
  }
  if (build.isTerminal === true) {
    return true;
  }
  if (typeof build.status !== 'string') {
    return false;
  }
  return TERMINAL_BUILD_STATUSES.has(build.status.trim().toLowerCase());
}

/**
 * Returns true if the Docker build can still have cancellation requested.
 */
export function isDockerBuildCancellable(build) {
  if (!build || typeof build !== 'object') {
    return false;
  }
  if (isDockerBuildTerminal(build) || build.cancelRequested === true) {
    return false;
  }
  if (typeof build.status !== 'string') {
    return false;
  }
  return CANCELLABLE_BUILD_STATUSES.has(build.status.trim().toLowerCase());
}

/**
 * Returns true only when a real (non-simulated) build succeeded and deployability is explicitly confirmed.
 */
export function isDockerBuildDeployable(build, verifiedImage = null) {
  if (!build || typeof build !== 'object') {
    return false;
  }
  if (build.isSimulated === true || !isDockerBuildTerminal(build)) {
    return false;
  }
  if (typeof build.status !== 'string' || build.status.trim().toLowerCase() !== 'succeeded') {
    return false;
  }
  if (verifiedImage !== null && verifiedImage !== undefined) {
    if (typeof verifiedImage !== 'object' || verifiedImage.isSimulated === true) {
      return false;
    }
    return verifiedImage.isDeployable === true;
  }
  return build.isDeployable === true;
}

/**
 * Parses a GitHub repository full name ("owner/repo") into validated segments, or null if invalid.
 */
export function parseRepoFullName(repoFullName) {
  if (typeof repoFullName !== 'string') {
    return null;
  }
  const trimmed = repoFullName.trim();
  if (!trimmed) {
    return null;
  }
  const parts = trimmed.split('/');
  if (parts.length !== 2) {
    return null;
  }
  const [owner, repoName] = parts;
  if (
    !owner ||
    !repoName ||
    owner === '.' ||
    owner === '..' ||
    repoName === '.' ||
    repoName === '..' ||
    !REPO_SEGMENT_REGEX.test(owner) ||
    !REPO_SEGMENT_REGEX.test(repoName)
  ) {
    return null;
  }
  return {
    owner,
    repoName,
    repoFullName: `${owner}/${repoName}`,
  };
}

const VALID_CONTAINER_STATUSES = new Set([
  'creating',
  'created',
  'starting',
  'running',
  'stopping',
  'stopped',
  'restarting',
  'failed',
  'removing',
  'removed',
]);

const TRANSIENT_CONTAINER_STATUSES = new Set([
  'creating',
  'starting',
  'stopping',
  'restarting',
  'removing',
]);

const OWNERSHIP_AMBIGUITY_ERROR_CODE = 'RECOVERY_OWNERSHIP_AMBIGUITY';

function getNormalizedContainerStatus(container) {
  if (!container || typeof container !== 'object' || typeof container.status !== 'string') {
    return null;
  }
  const normalized = container.status.trim().toLowerCase();
  return VALID_CONTAINER_STATUSES.has(normalized) ? normalized : null;
}

function hasOwnershipAmbiguity(container) {
  return (
    typeof container?.errorCode === 'string' &&
    container.errorCode.trim().toUpperCase() === OWNERSHIP_AMBIGUITY_ERROR_CODE
  );
}

/**
 * Returns true if the container holds active runtime lifecycle state or protected capacity quota.
 * Matches backend HoldsCapacityQuota semantics and fails closed on invalid input.
 */
export function isDockerContainerActive(container) {
  const status = getNormalizedContainerStatus(container);
  if (!status) {
    return false;
  }
  if (status === 'removed') {
    return false;
  }
  if (status === 'failed') {
    return container.cleanupPending === true;
  }
  return true;
}

/**
 * Returns true only when starting a container is safe and eligible on the backend.
 * Blocks transient states, Running/Removing/Failed/Removed, cleanupPending, and ownership ambiguity.
 */
export function canStartDockerContainer(container) {
  const status = getNormalizedContainerStatus(container);
  if (!status || container.cleanupPending === true || hasOwnershipAmbiguity(container)) {
    return false;
  }
  if (TRANSIENT_CONTAINER_STATUSES.has(status)) {
    return false;
  }
  return status === 'created' || status === 'stopped';
}

/**
 * Returns true only when stopping a container is safe (currently Running, unlocked/clean).
 */
export function canStopDockerContainer(container) {
  const status = getNormalizedContainerStatus(container);
  if (!status || container.cleanupPending === true || hasOwnershipAmbiguity(container)) {
    return false;
  }
  return status === 'running';
}

/**
 * Returns true only when restarting a container is safe (Running without cleanupPending or conflicts).
 */
export function canRestartDockerContainer(container) {
  const status = getNormalizedContainerStatus(container);
  if (
    !status ||
    container.cleanupPending === true ||
    hasOwnershipAmbiguity(container) ||
    container.errorCode === 'START_PORT_CONFLICT'
  ) {
    return false;
  }
  return status === 'running';
}

/**
 * Returns true when removing a container is eligible on the backend.
 * Permits cleanup retry for cleanupPending records (excluding Removed and RECOVERY_OWNERSHIP_AMBIGUITY),
 * while blocking unsafe normal transient states.
 */
export function canRemoveDockerContainer(container) {
  const status = getNormalizedContainerStatus(container);
  if (!status || status === 'removed' || hasOwnershipAmbiguity(container)) {
    return false;
  }
  if (container.cleanupPending === true) {
    return true;
  }
  if (TRANSIENT_CONTAINER_STATUSES.has(status)) {
    return false;
  }
  return status === 'created' || status === 'running' || status === 'stopped' || status === 'failed';
}
