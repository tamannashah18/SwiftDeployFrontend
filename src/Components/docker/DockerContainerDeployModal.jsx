import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Col, Form, Modal, Row, Spinner } from 'react-bootstrap';
import { AlertTriangle, Box, Plus, Rocket, ShieldAlert, Trash2 } from 'lucide-react';
import { deployDockerContainer, isDockerBuildDeployable } from '../../api/docker';
import '../../css/Docker.css';

const SAFE_ENV_KEY_REGEX = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_ENV_VARS = 50;
const MAX_ENV_VALUE_CHARS = 4096;
const BLOCKED_ENV_KEYS = new Set([
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DOCKER_HOST',
]);

const DEFAULT_RUNTIME_CAPS = {
  defaultMemoryLimitMb: 512,
  maxMemoryLimitMb: 2048,
  defaultCpuLimit: 0.5,
  maxCpuLimit: 2.0,
  defaultPidsLimit: 128,
  maxPidsLimit: 512,
};

function getValidExposedPorts(image) {
  if (!image || !Array.isArray(image.exposedPorts)) {
    return [];
  }
  return image.exposedPorts.filter(
    (port) => Number.isInteger(port) && port >= 1 && port <= 65535
  );
}

function createEmptyEnvRow(indexSeed) {
  return {
    id: `env-row-${Date.now()}-${indexSeed}-${Math.random().toString(36).slice(2, 7)}`,
    key: '',
    value: '',
  };
}

export function formatContainerDeployError(err) {
  if (!err) {
    return 'Container deployment failed.';
  }

  const code = err.errorCode || '';
  const detail = err.message || '';

  switch (code) {
    case 'IMAGE_NOT_DEPLOYABLE':
      return `[IMAGE_NOT_DEPLOYABLE] ${detail || 'No verified deployable image was found for this build.'}`;
    case 'IMAGE_MISSING_ON_DAEMON':
      return `[IMAGE_MISSING_ON_DAEMON] ${detail || 'The verified Docker image tag is missing from the active Docker Engine.'}`;
    case 'SIMULATION_MODE_MISMATCH':
      return `[SIMULATION_MODE_MISMATCH] ${detail || 'Simulated images cannot deploy on a real Docker Engine, and real images cannot deploy in simulation mode.'}`;
    case 'IMAGE_ENDPOINT_MISMATCH':
    case 'IMAGE_ENDPOINT_FINGERPRINT_MISSING':
    case 'ENGINE_FINGERPRINT_MISMATCH':
    case 'ENGINE_IDENTITY_REQUIRED':
      return `[${code}] ${detail || 'Image belongs to a different Docker Engine endpoint or engine identity is missing.'}`;
    case 'ROOT_CONTAINER_USER_REJECTED':
      return `[ROOT_CONTAINER_USER_REJECTED] ${detail || 'Deployable image runs as root/UID 0/GID 0, which violates non-root security policy.'}`;
    case 'CONTAINER_PORT_REQUIRED':
      return `[CONTAINER_PORT_REQUIRED] ${detail || 'Specify a container port (1-65535) because the image does not expose a single valid port.'}`;
    case 'INVALID_CONTAINER_PORT':
      return `[INVALID_CONTAINER_PORT] ${detail || 'Container port must be an integer between 1 and 65535.'}`;
    case 'RUNTIME_NOT_READY':
      return `[RUNTIME_NOT_READY] ${detail || 'Docker container runtime is still initializing.'}${err.runtimeState ? ` (State: ${err.runtimeState})` : ''}`;
    case 'DAEMON_OFFLINE':
      return `[DAEMON_OFFLINE] ${detail || 'Docker Engine is unreachable.'}`;
    case 'START_PORT_CONFLICT':
      return `[START_PORT_CONFLICT] ${detail || 'Allocated host port conflicted during container startup.'}`;
    case 'PortExhausted':
    case 'PORT_RANGE_EXHAUSTED':
      return `[${code}] ${detail || 'No free host ports remain in the configured DockerRuntime port range.'}`;
    case 'QuotaExceeded':
    case 'USER_CONTAINER_QUOTA_EXCEEDED':
    case 'GLOBAL_CONTAINER_QUOTA_EXCEEDED':
      return `[${code}] ${detail || 'Container capacity quota reached. Remove unused containers and retry.'}`;
    case 'CleanupPending':
    case 'CLEANUP_PENDING':
      return `[${code}] ${detail || 'Previous container cleanup is pending reconciliation. Retry shortly.'}`;
    case 'DaemonError':
    case 'DAEMON_ERROR':
      return `[${code}] ${detail || 'Docker Engine returned an execution error.'}`;
    default:
      if (err.status === 429) {
        return `[${code || 'QuotaExceeded'}] ${detail || 'Container quota limit reached (429).'}`;
      }
      if (err.status === 502) {
        return `[${code || 'DaemonError'}] ${detail || 'Docker Engine gateway error (502).'}`;
      }
      if (err.status === 503) {
        return `[${code || 'ServiceUnavailable'}] ${detail || 'Runtime service temporarily unavailable (503).'}`;
      }
      return code ? `[${code}] ${detail || 'Container deployment failed.'}` : detail || 'Container deployment failed.';
  }
}

const DockerContainerDeployModal = ({
  show = true,
  build = null,
  image = null,
  imageVerified = null,
  engineAvailable = true,
  runtimeCaps = null,
  onContainerDeployed = null,
  onClose = null,
}) => {
  const effectiveCaps = useMemo(
    () => ({
      ...DEFAULT_RUNTIME_CAPS,
      ...(runtimeCaps && typeof runtimeCaps === 'object' ? runtimeCaps : {}),
    }),
    [runtimeCaps]
  );

  const exposedPorts = useMemo(() => getValidExposedPorts(image), [image]);

  const [containerPort, setContainerPort] = useState('');
  const [envRows, setEnvRows] = useState([]);
  const [memoryLimitMb, setMemoryLimitMb] = useState(String(effectiveCaps.defaultMemoryLimitMb));
  const [cpuLimit, setCpuLimit] = useState(String(effectiveCaps.defaultCpuLimit));
  const [pidsLimit, setPidsLimit] = useState(String(effectiveCaps.defaultPidsLimit));
  const [restartPolicy, setRestartPolicy] = useState('no');
  const [autoStart, setAutoStart] = useState(true);

  const [formError, setFormError] = useState(null);
  const [isDeploying, setIsDeploying] = useState(false);

  // Sync default port whenever target build/image changes and clear prior sensitive state.
  useEffect(() => {
    setFormError(null);
    setEnvRows([]);
    setMemoryLimitMb(String(effectiveCaps.defaultMemoryLimitMb));
    setCpuLimit(String(effectiveCaps.defaultCpuLimit));
    setPidsLimit(String(effectiveCaps.defaultPidsLimit));
    setRestartPolicy('no');
    setAutoStart(true);
    setContainerPort(exposedPorts.length === 1 ? String(exposedPorts[0]) : '');
  }, [build?.buildId, image?.imageRecordId, exposedPorts, effectiveCaps]);

  // Clear transient environment values on unmount cleanly.
  useEffect(() => {
    return () => {
      setEnvRows([]);
    };
  }, []);

  const hasVerifiedImageMatch = Boolean(
    build &&
      image &&
      typeof image === 'object' &&
      imageVerified !== false &&
      image.buildId === build.buildId &&
      (!build.dockerImageRecordId ||
        !image.imageRecordId ||
        image.imageRecordId === build.dockerImageRecordId)
  );

  const isEligible = Boolean(
    build &&
      image &&
      build.status === 'Succeeded' &&
      build.isTerminal === true &&
      build.isSimulated !== true &&
      image.isSimulated !== true &&
      hasVerifiedImageMatch &&
      isDockerBuildDeployable(build, image)
  );

  const parsedMemory = Number(memoryLimitMb);
  const parsedCpu = Number(cpuLimit);
  const parsedPids = Number(pidsLimit);

  const memoryExceedsRuntimeCap =
    Number.isFinite(parsedMemory) &&
    parsedMemory >= 64 &&
    parsedMemory <= 32768 &&
    parsedMemory > effectiveCaps.maxMemoryLimitMb;
  const cpuExceedsRuntimeCap =
    Number.isFinite(parsedCpu) &&
    parsedCpu >= 0.1 &&
    parsedCpu <= 32 &&
    parsedCpu > effectiveCaps.maxCpuLimit;
  const pidsExceedsRuntimeCap =
    Number.isFinite(parsedPids) &&
    parsedPids >= 16 &&
    parsedPids <= 8192 &&
    parsedPids > effectiveCaps.maxPidsLimit;

  const clearSensitiveFields = () => {
    setEnvRows([]);
  };

  const handleClose = () => {
    if (isDeploying) return;
    clearSensitiveFields();
    setFormError(null);
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  const handleAddEnvRow = () => {
    if (envRows.length >= MAX_ENV_VARS) return;
    setEnvRows((prev) => [...prev, createEmptyEnvRow(prev.length + 1)]);
  };

  const handleUpdateEnvRow = (id, field, nextVal) => {
    setEnvRows((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: nextVal } : row))
    );
    setFormError(null);
  };

  const handleRemoveEnvRow = (id) => {
    setEnvRows((prev) => prev.filter((row) => row.id !== id));
    setFormError(null);
  };

  const validateBeforeSubmit = () => {
    if (!isEligible) {
      return 'Selected build and image are not verified as deployable.';
    }

    const trimmedPort = String(containerPort).trim();
    if (!trimmedPort) {
      return exposedPorts.length === 1
        ? 'Container port is required.'
        : 'ContainerPort is required when image does not expose exactly one valid port.';
    }
    const portNum = Number(trimmedPort);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return 'ContainerPort must be a whole number between 1 and 65535.';
    }

    if (!Number.isInteger(parsedMemory) || parsedMemory < 64 || parsedMemory > 32768) {
      return 'Memory limit must be an integer between 64 and 32768 MB.';
    }
    if (parsedMemory > effectiveCaps.maxMemoryLimitMb) {
      return `Memory limit exceeds active backend runtime cap of ${effectiveCaps.maxMemoryLimitMb} MB.`;
    }

    if (!Number.isFinite(parsedCpu) || parsedCpu < 0.1 || parsedCpu > 32) {
      return 'CPU limit must be between 0.1 and 32.0.';
    }
    if (parsedCpu > effectiveCaps.maxCpuLimit) {
      return `CPU limit exceeds active backend runtime cap of ${effectiveCaps.maxCpuLimit}.`;
    }

    if (!Number.isInteger(parsedPids) || parsedPids < 16 || parsedPids > 8192) {
      return 'PIDs limit must be an integer between 16 and 8192.';
    }
    if (parsedPids > effectiveCaps.maxPidsLimit) {
      return `PIDs limit exceeds active backend runtime cap of ${effectiveCaps.maxPidsLimit}.`;
    }

    if (restartPolicy !== 'no' && restartPolicy !== 'on-failure') {
      return "Restart policy must be 'no' or 'on-failure'.";
    }

    const nonBlankRows = envRows.filter(
      (row) => row.key.length > 0 || row.value.length > 0
    );
    if (nonBlankRows.length > MAX_ENV_VARS) {
      return `At most ${MAX_ENV_VARS} environment variables are allowed per container.`;
    }

    const seenKeys = new Set();
    const envMap = {};
    for (const row of nonBlankRows) {
      const key = row.key.trim();
      if (!SAFE_ENV_KEY_REGEX.test(key)) {
        return `Invalid environment key '${key || '(empty)'}'. Keys must start with a letter or underscore and use up to 128 ASCII letters, digits, or underscores.`;
      }
      if (BLOCKED_ENV_KEYS.has(key.toUpperCase())) {
        return `Environment variable '${key}' is blocked for container security.`;
      }
      if (seenKeys.has(key)) {
        return `Duplicate environment variable key '${key}'.`;
      }
      if (row.value.includes('\0')) {
        return `Environment variable '${key}' contains an invalid null character.`;
      }
      if (row.value.length > MAX_ENV_VALUE_CHARS) {
        return `Environment variable '${key}' exceeds the ${MAX_ENV_VALUE_CHARS}-character limit.`;
      }

      seenKeys.add(key);
      envMap[key] = row.value;
    }

    return {
      portNum,
      envMap: Object.keys(envMap).length > 0 ? envMap : null,
    };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);

    const validationResult = validateBeforeSubmit();
    if (typeof validationResult === 'string') {
      setFormError(validationResult);
      return;
    }

    setIsDeploying(true);
    try {
      const deployed = await deployDockerContainer({
        buildId: build.buildId,
        projectId: build.projectId || null,
        containerPort: validationResult.portNum,
        environment: validationResult.envMap,
        memoryLimitMb: parsedMemory,
        cpuLimit: parsedCpu,
        pidsLimit: parsedPids,
        restartPolicy,
        autoStart,
      });

      clearSensitiveFields();
      if (typeof onContainerDeployed === 'function') {
        onContainerDeployed(deployed);
      }
    } catch (err) {
      setFormError(formatContainerDeployError(err));
    } finally {
      setIsDeploying(false);
    }
  };

  return (
    <Modal
      show={show}
      onHide={handleClose}
      size="lg"
      centered
      backdrop={isDeploying ? 'static' : true}
      data-testid="docker-container-deploy-modal"
    >
      <Modal.Header
        closeButton={!isDeploying}
        style={{ backgroundColor: '#2d1b4e', borderColor: '#6c3fb5', color: '#ffffff' }}
      >
        <Modal.Title className="d-flex align-items-center gap-2 fs-5">
          <Rocket size={18} style={{ color: '#b89dff' }} />
          <span>Deploy Application Container</span>
        </Modal.Title>
      </Modal.Header>

      <Form onSubmit={handleSubmit}>
        <Modal.Body style={{ backgroundColor: '#1a0033', color: '#ffffff' }}>
          {engineAvailable === false && (
            <div className="docker-banner-warning small mb-3" data-testid="deploy-engine-offline-warning">
              <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
                <AlertTriangle size={15} />
                <span>Docker Engine Unavailable</span>
              </div>
              <div>
                The active Docker Engine is currently offline or degraded. Container deployment is unavailable or will return a runtime/daemon error until connectivity recovers.
              </div>
            </div>
          )}

          {!isEligible && (
            <div className="docker-banner-danger small mb-3" data-testid="deploy-ineligible-banner">
              <div className="d-flex align-items-center gap-2 fw-semibold mb-1">
                <ShieldAlert size={15} />
                <span>Image Not Eligible for Deployment</span>
              </div>
              <div>
                Deployment requires a completed, terminal, non-simulated build with verified image confirmation (`isDeployable === true`).
              </div>
            </div>
          )}

          {formError && (
            <Alert variant="danger" role="alert" data-testid="deploy-modal-error">
              {formError}
            </Alert>
          )}

          {/* Verified Target Summary */}
          <div className="docker-card-subtle p-3 mb-3">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
              <div className="d-flex align-items-center gap-2 fw-semibold">
                <Box size={16} style={{ color: '#b89dff' }} />
                <span>Verified Image Target</span>
              </div>
              {image && (
                <Badge bg={image.isSimulated ? 'warning' : 'success'} text={image.isSimulated ? 'dark' : 'light'}>
                  {image.isSimulated ? 'Simulated (Blocked)' : `${image.os || 'linux'} / ${image.architecture || 'unknown'}`}
                </Badge>
              )}
            </div>
            <Row className="g-2 small">
              <Col md={6}>
                <div className="docker-keyval-row">
                  <span className="docker-keyval-label">Build ID</span>
                  <span className="docker-keyval-value">{build?.buildId || 'N/A'}</span>
                </div>
              </Col>
              <Col md={6}>
                <div className="docker-keyval-row">
                  <span className="docker-keyval-label">Image Tag</span>
                  <span className="docker-keyval-value">
                    {image?.displayTag || image?.imageTag || 'Unverified'}
                  </span>
                </div>
              </Col>
              {build?.projectId && (
                <Col md={12}>
                  <div className="docker-keyval-row">
                    <span className="docker-keyval-label">Project ID</span>
                    <span className="docker-keyval-value">{build.projectId}</span>
                  </div>
                </Col>
              )}
            </Row>
          </div>

          {/* Port Configuration */}
          <Row className="g-3 mb-3">
            <Col md={6}>
              <Form.Group controlId="deploy-container-port">
                <Form.Label className="small text-light-emphasis">Container Port (1–65535)</Form.Label>
                <Form.Control
                  type="number"
                  min={1}
                  max={65535}
                  className="docker-input"
                  placeholder={exposedPorts.length === 1 ? String(exposedPorts[0]) : 'e.g. 8080'}
                  value={containerPort}
                  onChange={(e) => {
                    setContainerPort(e.target.value);
                    setFormError(null);
                  }}
                />
                <Form.Text style={{ color: '#b8a3d9' }}>
                  {exposedPorts.length === 1
                    ? `Auto-selected from image EXPOSE port ${exposedPorts[0]}.`
                    : exposedPorts.length > 1
                      ? `Image exposes multiple ports (${exposedPorts.join(', ')}); choose one explicitly.`
                      : 'Image declares no valid EXPOSE ports; enter target port explicitly.'}
                </Form.Text>
              </Form.Group>
            </Col>

            <Col md={6}>
              <Form.Group controlId="deploy-restart-policy">
                <Form.Label className="small text-light-emphasis">Restart Policy</Form.Label>
                <Form.Select
                  className="docker-input"
                  value={restartPolicy}
                  onChange={(e) => setRestartPolicy(e.target.value)}
                >
                  <option value="no">no (Do not auto-restart)</option>
                  <option value="on-failure">on-failure (Retry on non-zero exit)</option>
                </Form.Select>
              </Form.Group>
            </Col>
          </Row>

          {exposedPorts.length > 1 && (
            <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
              <span className="small" style={{ color: '#b8a3d9' }}>Exposed ports:</span>
              {exposedPorts.map((port) => (
                <Button
                  key={port}
                  type="button"
                  size="sm"
                  variant={String(containerPort) === String(port) ? 'primary' : 'outline-light'}
                  className={String(containerPort) === String(port) ? 'docker-btn-primary' : ''}
                  onClick={() => {
                    setContainerPort(String(port));
                    setFormError(null);
                  }}
                >
                  :{port}
                </Button>
              ))}
            </div>
          )}

          {/* Hardened Resource Limits */}
          <div className="docker-card-subtle p-3 mb-3">
            <div className="fw-semibold small mb-2 text-white">Resource Limits & Startup</div>
            <Row className="g-3">
              <Col md={4}>
                <Form.Group controlId="deploy-memory-limit">
                  <Form.Label className="small text-light-emphasis">Memory (MB)</Form.Label>
                  <Form.Control
                    type="number"
                    min={64}
                    max={32768}
                    className="docker-input"
                    value={memoryLimitMb}
                    onChange={(e) => {
                      setMemoryLimitMb(e.target.value);
                      setFormError(null);
                    }}
                  />
                  <Form.Text style={{ color: memoryExceedsRuntimeCap ? '#fbbf24' : '#b8a3d9' }}>
                    {memoryExceedsRuntimeCap
                      ? `Exceeds backend runtime cap (${effectiveCaps.maxMemoryLimitMb} MB).`
                      : `64–${effectiveCaps.maxMemoryLimitMb} MB runtime cap (DTO max 32768).`}
                  </Form.Text>
                </Form.Group>
              </Col>

              <Col md={4}>
                <Form.Group controlId="deploy-cpu-limit">
                  <Form.Label className="small text-light-emphasis">CPU Cores</Form.Label>
                  <Form.Control
                    type="number"
                    step="0.1"
                    min={0.1}
                    max={32}
                    className="docker-input"
                    value={cpuLimit}
                    onChange={(e) => {
                      setCpuLimit(e.target.value);
                      setFormError(null);
                    }}
                  />
                  <Form.Text style={{ color: cpuExceedsRuntimeCap ? '#fbbf24' : '#b8a3d9' }}>
                    {cpuExceedsRuntimeCap
                      ? `Exceeds backend runtime cap (${effectiveCaps.maxCpuLimit}).`
                      : `0.1–${effectiveCaps.maxCpuLimit} runtime cap (DTO max 32).`}
                  </Form.Text>
                </Form.Group>
              </Col>

              <Col md={4}>
                <Form.Group controlId="deploy-pids-limit">
                  <Form.Label className="small text-light-emphasis">PIDs Limit</Form.Label>
                  <Form.Control
                    type="number"
                    min={16}
                    max={8192}
                    className="docker-input"
                    value={pidsLimit}
                    onChange={(e) => {
                      setPidsLimit(e.target.value);
                      setFormError(null);
                    }}
                  />
                  <Form.Text style={{ color: pidsExceedsRuntimeCap ? '#fbbf24' : '#b8a3d9' }}>
                    {pidsExceedsRuntimeCap
                      ? `Exceeds backend runtime cap (${effectiveCaps.maxPidsLimit}).`
                      : `16–${effectiveCaps.maxPidsLimit} runtime cap (DTO max 8192).`}
                  </Form.Text>
                </Form.Group>
              </Col>
            </Row>

            <Form.Group controlId="deploy-auto-start" className="mt-3">
              <Form.Check
                type="checkbox"
                label="Start container automatically after creation (AutoStart)"
                checked={autoStart}
                onChange={(e) => setAutoStart(e.target.checked)}
              />
            </Form.Group>
          </div>

          {/* Transient Write-Only Environment Variables */}
          <div className="docker-card-subtle p-3">
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
              <div>
                <div className="fw-semibold small text-white">Environment Variables (Write-Only)</div>
                <div className="small" style={{ color: '#b8a3d9' }}>
                  Delivered transiently to the container and cleared on close or completion (max {MAX_ENV_VARS}). Never saved in browser storage.
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline-light"
                onClick={handleAddEnvRow}
                disabled={envRows.length >= MAX_ENV_VARS}
              >
                <Plus size={14} className="me-1" />
                Add Variable
              </Button>
            </div>

            {envRows.length === 0 ? (
              <div className="small text-light-emphasis">No custom environment variables configured.</div>
            ) : (
              <div className="d-flex flex-column gap-2">
                {envRows.map((row, idx) => (
                  <Row key={row.id} className="g-2 align-items-center" data-testid={`deploy-env-row-${idx}`}>
                    <Col sm={5}>
                      <Form.Control
                        type="text"
                        size="sm"
                        aria-label={`Environment Key ${idx + 1}`}
                        className="docker-input font-monospace"
                        placeholder="KEY_NAME"
                        value={row.key}
                        onChange={(e) => handleUpdateEnvRow(row.id, 'key', e.target.value)}
                      />
                    </Col>
                    <Col sm={6}>
                      <Form.Control
                        type="password"
                        size="sm"
                        autoComplete="new-password"
                        aria-label={`Environment Value ${idx + 1}`}
                        className="docker-input font-monospace"
                        placeholder="Secret value (write-only)"
                        value={row.value}
                        onChange={(e) => handleUpdateEnvRow(row.id, 'value', e.target.value)}
                      />
                    </Col>
                    <Col sm={1} className="text-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline-danger"
                        aria-label={`Remove Variable ${idx + 1}`}
                        onClick={() => handleRemoveEnvRow(row.id)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </Col>
                  </Row>
                ))}
              </div>
            )}
          </div>
        </Modal.Body>

        <Modal.Footer style={{ backgroundColor: '#2d1b4e', borderColor: '#6c3fb5' }}>
          <Button type="button" variant="outline-light" onClick={handleClose} disabled={isDeploying}>
            Cancel
          </Button>
          <Button
            type="submit"
            className="docker-btn-primary"
            disabled={!isEligible || isDeploying}
          >
            {isDeploying ? (
              <>
                <Spinner animation="border" size="sm" className="me-2" />
                Deploying Container...
              </>
            ) : (
              <>
                <Rocket size={15} className="me-2" />
                Deploy Container
              </>
            )}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
};

export default DockerContainerDeployModal;
