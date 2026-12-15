import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card } from 'react-bootstrap';
import { FaBoxOpen, FaDocker, FaLayerGroup, FaPlus, FaSyncAlt, FaBroadcastTower, FaTimes } from 'react-icons/fa';
import { NavigationBar } from '../Components/NavigationBar';
import DockerEngineStatusCard from '../Components/docker/DockerEngineStatusCard';
import DockerBuildWizard from '../Components/docker/DockerBuildWizard';
import DockerBuildsPanel from '../Components/docker/DockerBuildsPanel';
import DockerContainersPanel from '../Components/docker/DockerContainersPanel';
import DockerContainerDeployModal from '../Components/docker/DockerContainerDeployModal';
import {
  formatContainerHostBinding,
  getDockerHealth,
  getDockerSystemInfo,
  getPublicContainerUrl,
} from '../api/docker';
import { useDockerRealtime } from '../Contexts/DockerRealtimeContext';
import '../css/Responsive.css';
import '../css/Docker.css';

function hubBadgeClass(state) {
  if (state === 'connected') return 'docker-badge--success';
  if (state === 'connecting' || state === 'reconnecting') return 'docker-badge--warning';
  if (state === 'error') return 'docker-badge--danger';
  return 'docker-badge--neutral';
}

function DockerManagement() {
  const [activeTab, setActiveTab] = useState('overview');
  const [health, setHealth] = useState(null);
  const [systemInfo, setSystemInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [showBuildWizard, setShowBuildWizard] = useState(false);
  const [selectedBuildId, setSelectedBuildId] = useState(null);
  const [buildsRefreshTrigger, setBuildsRefreshTrigger] = useState(0);
  const [enqueueSuccessNotice, setEnqueueSuccessNotice] = useState(null);
  const [deployTarget, setDeployTarget] = useState(null); // { build, image }
  const [selectedContainerId, setSelectedContainerId] = useState(null);
  const [containersRefreshTrigger, setContainersRefreshTrigger] = useState(0);
  const [deploySuccessNotice, setDeploySuccessNotice] = useState(null);

  const { buildHubState, containerHubState } = useDockerRealtime();

  const handleToggleWizard = useCallback(() => {
    setShowBuildWizard((prev) => {
      const next = !prev;
      if (next) {
        setEnqueueSuccessNotice(null);
      }
      return next;
    });
  }, []);

  const handleBuildEnqueued = useCallback((build) => {
    setShowBuildWizard(false);
    const newBuildId = build?.buildId || null;
    if (newBuildId) {
      setSelectedBuildId(newBuildId);
    }
    setBuildsRefreshTrigger((prev) => prev + 1);
    setEnqueueSuccessNotice({
      buildId: newBuildId,
      status: build?.status || 'Queued',
      isSimulated: Boolean(build?.isSimulated),
    });
  }, []);

  const handleOpenDeployModal = useCallback((build, image) => {
    setDeploySuccessNotice(null);
    setDeployTarget({ build, image });
  }, []);

  const handleContainerDeployed = useCallback((container) => {
    setDeployTarget(null);
    const deployedId = container?.containerId || null;
    if (deployedId) {
      setSelectedContainerId(deployedId);
    }
    setContainersRefreshTrigger((prev) => prev + 1);
    setDeploySuccessNotice({
      containerId: deployedId,
      containerName: container?.containerName || deployedId,
      status: container?.status || 'Created',
      accessUrl: getPublicContainerUrl(container),
      hostBinding: formatContainerHostBinding(container),
    });
  }, []);

  const fetchEngineData = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setError('');

    try {
      const [healthRes, sysRes] = await Promise.allSettled([
        getDockerHealth(),
        getDockerSystemInfo(),
      ]);

      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
      } else {
        setHealth(null);
        setError(healthRes.reason?.message || 'Failed to load Docker Engine health.');
      }

      if (sysRes.status === 'fulfilled') {
        setSystemInfo(sysRes.value);
      } else {
        setSystemInfo(null);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchEngineData(false);
  }, [fetchEngineData]);

  return (
    <div className="docker-page">
      <NavigationBar />

      <div className="docker-main-content">
        <div className="docker-header">
          <div>
            <div className="d-flex align-items-center gap-2">
              <FaDocker size={28} style={{ color: '#b89dff' }} />
              <h2 className="mb-0" style={{ color: '#ffffff' }}>Docker Management</h2>
            </div>
            <p className="docker-subtitle">
              Engine diagnostics, runtime containers, and image builds across SwiftDeploy
            </p>
          </div>

          <div className="d-flex align-items-center gap-2 flex-wrap">
            <span
              className={`docker-badge ${hubBadgeClass(buildHubState)}`}
              title="SignalR Build Hub status"
              data-testid="docker-build-hub-badge"
            >
              <FaBroadcastTower size={11} /> Build Hub: {buildHubState}
            </span>
            <span
              className={`docker-badge ${hubBadgeClass(containerHubState)}`}
              title="SignalR Container Hub status"
              data-testid="docker-container-hub-badge"
            >
              <FaBroadcastTower size={11} /> Container Hub: {containerHubState}
            </span>
            <Button
              variant="outline-light"
              size="sm"
              onClick={() => fetchEngineData(true)}
              disabled={loading || refreshing}
              style={{ borderColor: '#6c3fb5' }}
            >
              <FaSyncAlt className="me-1" /> Refresh Engine
            </Button>
          </div>
        </div>

        <div className="docker-tabs" role="tablist" aria-label="Docker management sections">
          <div
            role="tab"
            tabIndex={0}
            aria-selected={activeTab === 'overview'}
            className={`docker-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveTab('overview'); }}
          >
            Overview
          </div>
          <div
            role="tab"
            tabIndex={0}
            aria-selected={activeTab === 'containers'}
            className={`docker-tab ${activeTab === 'containers' ? 'active' : ''}`}
            onClick={() => setActiveTab('containers')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveTab('containers'); }}
          >
            Containers
          </div>
          <div
            role="tab"
            tabIndex={0}
            aria-selected={activeTab === 'builds'}
            className={`docker-tab ${activeTab === 'builds' ? 'active' : ''}`}
            onClick={() => setActiveTab('builds')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setActiveTab('builds'); }}
          >
            Builds & Images
          </div>
        </div>

        {activeTab === 'overview' && (
          <div className="d-flex flex-column gap-4">
            <DockerEngineStatusCard
              health={health}
              systemInfo={systemInfo}
              loading={loading}
              refreshing={refreshing}
              error={error}
              onRefresh={() => fetchEngineData(true)}
            />

            <div className="row g-3">
              <div className="col-md-6">
                <Card className="docker-card h-100">
                  <Card.Body className="p-4">
                    <div className="d-flex align-items-center gap-2 mb-2">
                      <FaBoxOpen style={{ color: '#b89dff' }} />
                      <h6 className="mb-0">Application Containers</h6>
                    </div>
                    <p className="small mb-3" style={{ color: '#b8a3d9' }}>
                      Manage deployed non-root application containers, start/stop/restart lifecycle, redacted stdout/stderr logs, and live resource metrics.
                    </p>
                    <Button
                      size="sm"
                      variant="outline-light"
                      style={{ borderColor: '#6c3fb5' }}
                      onClick={() => setActiveTab('containers')}
                    >
                      Open Containers Tab
                    </Button>
                  </Card.Body>
                </Card>
              </div>

              <div className="col-md-6">
                <Card className="docker-card h-100">
                  <Card.Body className="p-4">
                    <div className="d-flex align-items-center gap-2 mb-2">
                      <FaLayerGroup style={{ color: '#b89dff' }} />
                      <h6 className="mb-0">Image Builds & Dockerfiles</h6>
                    </div>
                    <p className="small mb-3" style={{ color: '#b8a3d9' }}>
                      Generate AI-assisted Dockerfiles and .dockerignore rules, queue multi-step builds with live progress streaming, and promote verified images.
                    </p>
                    <Button
                      size="sm"
                      variant="outline-light"
                      style={{ borderColor: '#6c3fb5' }}
                      onClick={() => setActiveTab('builds')}
                    >
                      Open Builds & Images Tab
                    </Button>
                  </Card.Body>
                </Card>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'containers' && (
          <div className="d-flex flex-column gap-4 docker-workspace-stack" data-testid="docker-containers-workspace">
            {deploySuccessNotice && (
              <Alert
                variant="success"
                dismissible
                onClose={() => setDeploySuccessNotice(null)}
                data-testid="container-deployed-alert"
                className="mb-0"
              >
                <div className="fw-semibold">
                  Container deployed: {deploySuccessNotice.containerName} — status: {deploySuccessNotice.status}.
                </div>
                <div className="small mt-1">
                  {deploySuccessNotice.accessUrl ? (
                    <>
                      Public endpoint:{' '}
                      <a href={deploySuccessNotice.accessUrl} target="_blank" rel="noopener noreferrer">
                        {deploySuccessNotice.accessUrl}
                      </a>
                    </>
                  ) : (
                    <>
                      No public URL configured ({deploySuccessNotice.hostBinding}).
                    </>
                  )}
                </div>
              </Alert>
            )}

            <DockerContainersPanel
              initialSelectedContainerId={selectedContainerId}
              refreshTrigger={containersRefreshTrigger}
            />
          </div>
        )}

        {activeTab === 'builds' && (
          <div className="d-flex flex-column gap-4 docker-workspace-stack" data-testid="docker-builds-workspace">
            <Card className="docker-card">
              <Card.Body className="p-4 d-flex flex-wrap justify-content-between align-items-center gap-3">
                <div>
                  <div className="d-flex align-items-center gap-2 mb-1">
                    <FaLayerGroup style={{ color: '#b89dff' }} />
                    <h5 className="mb-0" style={{ color: '#ffffff' }}>Builds & Images</h5>
                  </div>
                  <p className="mb-0 small" style={{ color: '#b8a3d9' }}>
                    Generate and validate Docker configurations, queue builds, monitor live progress, and cancel active runs.
                  </p>
                </div>

                <Button
                  type="button"
                  size="sm"
                  className={showBuildWizard ? '' : 'docker-btn-primary'}
                  variant={showBuildWizard ? 'outline-light' : 'primary'}
                  style={showBuildWizard ? { borderColor: '#6c3fb5' } : undefined}
                  onClick={handleToggleWizard}
                >
                  {showBuildWizard ? (
                    <>
                      <FaTimes className="me-1" /> Close Build Wizard
                    </>
                  ) : (
                    <>
                      <FaPlus className="me-1" /> New Docker Build
                    </>
                  )}
                </Button>
              </Card.Body>
            </Card>

            {enqueueSuccessNotice && (
              <Alert
                variant="success"
                dismissible
                onClose={() => setEnqueueSuccessNotice(null)}
                data-testid="build-enqueued-alert"
                className="mb-0"
              >
                <div className="fw-semibold">
                  Docker build queued{enqueueSuccessNotice.buildId ? ` (${enqueueSuccessNotice.buildId})` : ''} — status: {enqueueSuccessNotice.status}.
                </div>
                <div className="small mt-1">
                  The build has been added to the background queue and the image is not built or deployable yet. Track live progress, logs, and image verification below.
                  {enqueueSuccessNotice.isSimulated ? ' Simulated builds never produce deployable images.' : ''}
                </div>
              </Alert>
            )}

            {deploySuccessNotice && (
              <Alert
                variant="success"
                dismissible
                onClose={() => setDeploySuccessNotice(null)}
                data-testid="container-deployed-alert"
                className="mb-0"
              >
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <div>
                    <div className="fw-semibold">
                      Container deployed: {deploySuccessNotice.containerName} — status: {deploySuccessNotice.status}.
                    </div>
                    <div className="small mt-1">
                      {deploySuccessNotice.accessUrl ? (
                        <>
                          Public endpoint:{' '}
                          <a href={deploySuccessNotice.accessUrl} target="_blank" rel="noopener noreferrer">
                            {deploySuccessNotice.accessUrl}
                          </a>
                        </>
                      ) : (
                        <>No public URL configured ({deploySuccessNotice.hostBinding}).</>
                      )}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline-success"
                    onClick={() => setActiveTab('containers')}
                  >
                    Open Containers Tab
                  </Button>
                </div>
              </Alert>
            )}

            {showBuildWizard && (
              <DockerBuildWizard
                onBuildEnqueued={handleBuildEnqueued}
                onCancel={() => setShowBuildWizard(false)}
              />
            )}

            <DockerBuildsPanel
              initialSelectedBuildId={selectedBuildId}
              refreshTrigger={buildsRefreshTrigger}
              onDeployBuild={handleOpenDeployModal}
            />

            {deployTarget && (
              <DockerContainerDeployModal
                show={Boolean(deployTarget)}
                build={deployTarget.build}
                image={deployTarget.image}
                engineAvailable={health ? Boolean(health.isAvailable) : true}
                onContainerDeployed={handleContainerDeployed}
                onClose={() => setDeployTarget(null)}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default DockerManagement;
