import React, { useCallback, useEffect, useState } from 'react';
import { Button, Card, Spinner } from 'react-bootstrap';
import {
  FaCheckCircle,
  FaDocker,
  FaExclamationTriangle,
  FaFlask,
  FaSyncAlt,
  FaArrowRight,
  FaServer,
} from 'react-icons/fa';
import { getDockerHealth, getDockerSystemInfo } from '../../api/docker';
import '../../css/Docker.css';

export function resolveDockerEngineState(health, error) {
  if (error && !health) {
    return {
      key: 'offline',
      label: 'Offline',
      badgeClass: 'docker-badge--danger',
      icon: FaExclamationTriangle,
    };
  }

  if (health?.isSimulation || health?.status === 'Simulation') {
    return {
      key: 'simulation',
      label: 'Simulation',
      badgeClass: 'docker-badge--warning',
      icon: FaFlask,
    };
  }

  if (health?.isAvailable) {
    return {
      key: 'healthy',
      label: health?.status || 'Healthy',
      badgeClass: 'docker-badge--success',
      icon: FaCheckCircle,
    };
  }

  return {
    key: 'offline',
    label: health?.status || 'Offline',
    badgeClass: 'docker-badge--danger',
    icon: FaExclamationTriangle,
  };
}

function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '—';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function formatCount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—';
}

/**
 * Reusable Docker Engine status & host metrics card.
 * Supports controlled props (e.g., inside DockerManagement) or `autoLoad` self-fetch (e.g., Dashboard).
 */
function DockerEngineStatusCard({
  compact = false,
  autoLoad = false,
  health: healthProp = null,
  systemInfo: systemInfoProp = null,
  loading: loadingProp = false,
  refreshing: refreshingProp = false,
  error: errorProp = '',
  onRefresh = null,
  onManage = null,
}) {
  const [internalHealth, setInternalHealth] = useState(null);
  const [internalSysInfo, setInternalSysInfo] = useState(null);
  const [internalLoading, setInternalLoading] = useState(Boolean(autoLoad));
  const [internalRefreshing, setInternalRefreshing] = useState(false);
  const [internalError, setInternalError] = useState('');

  const fetchSelf = useCallback(async (isManual = false) => {
    if (!autoLoad) return;
    if (isManual) setInternalRefreshing(true);
    else setInternalLoading(true);
    setInternalError('');

    try {
      const requests = compact
        ? [getDockerHealth()]
        : [getDockerHealth(), getDockerSystemInfo()];
      const results = await Promise.allSettled(requests);

      if (results[0].status === 'fulfilled') {
        setInternalHealth(results[0].value);
      } else {
        setInternalHealth(null);
        setInternalError(results[0].reason?.message || 'Unable to query Docker Engine health.');
      }

      if (!compact && results[1]) {
        if (results[1].status === 'fulfilled') {
          setInternalSysInfo(results[1].value);
        } else {
          setInternalSysInfo(null);
        }
      }
    } finally {
      setInternalLoading(false);
      setInternalRefreshing(false);
    }
  }, [autoLoad, compact]);

  useEffect(() => {
    if (autoLoad) {
      fetchSelf(false);
    }
  }, [autoLoad, fetchSelf]);

  const health = autoLoad ? internalHealth : healthProp;
  const systemInfo = autoLoad ? internalSysInfo : systemInfoProp;
  const loading = autoLoad ? internalLoading : loadingProp;
  const refreshing = autoLoad ? internalRefreshing : refreshingProp;
  const error = autoLoad ? internalError : errorProp;

  const handleRefresh = () => {
    if (onRefresh) {
      onRefresh();
    } else if (autoLoad) {
      fetchSelf(true);
    }
  };

  const stateInfo = resolveDockerEngineState(health, error);
  const StatusIcon = stateInfo.icon;

  const runningCount = health?.runningContainers;
  const totalContainers = health?.totalContainers;
  const totalImages = health?.totalImages;
  const osArch =
    health?.osType || health?.architecture
      ? `${health?.osType || 'unknown'} / ${health?.architecture || 'unknown'}`
      : '—';

  return (
    <Card className="docker-card shadow-sm" data-testid="docker-engine-status-card">
      <Card.Body className={compact ? 'p-3 p-md-4' : 'p-4'}>
        <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-3">
          <div className="d-flex align-items-center gap-3">
            <div
              className="d-flex align-items-center justify-content-center rounded-3"
              style={{
                width: compact ? '42px' : '48px',
                height: compact ? '42px' : '48px',
                backgroundColor: 'rgba(108, 63, 181, 0.28)',
                border: '1px solid #6c3fb5',
                color: '#b89dff',
              }}
            >
              <FaDocker size={compact ? 22 : 26} />
            </div>
            <div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <h5 className="mb-0" style={{ color: '#ffffff' }}>
                  Docker Engine
                </h5>
                {loading ? (
                  <span className="docker-badge docker-badge--neutral">
                    <Spinner animation="border" size="sm" /> Checking...
                  </span>
                ) : (
                  <span
                    className={`docker-badge ${stateInfo.badgeClass}`}
                    data-testid="docker-engine-status-badge"
                  >
                    <StatusIcon size={12} /> {stateInfo.label}
                  </span>
                )}
              </div>
              <div className="small mt-1" style={{ color: '#b8a3d9' }}>
                {health?.endpointSource
                  ? `${health.endpointSource}${health?.endpoint ? ` • ${health.endpoint}` : ''}`
                  : 'Engine health & daemon diagnostics'}
              </div>
            </div>
          </div>

          <div className="d-flex align-items-center gap-2">
            {(onRefresh || autoLoad) && (
              <Button
                variant="outline-light"
                size="sm"
                onClick={handleRefresh}
                disabled={loading || refreshing}
                style={{ borderColor: '#6c3fb5', color: '#e9e2f8' }}
                title="Refresh Docker Engine status"
              >
                {refreshing ? (
                  <>
                    <Spinner animation="border" size="sm" className="me-1" /> Refreshing...
                  </>
                ) : (
                  <>
                    <FaSyncAlt className="me-1" /> Refresh
                  </>
                )}
              </Button>
            )}
            {onManage && (
              <Button
                size="sm"
                className="docker-btn-primary"
                onClick={onManage}
              >
                Open Docker Console <FaArrowRight className="ms-1" />
              </Button>
            )}
          </div>
        </div>

        {!loading && error && (
          <div className="docker-banner-danger mb-3" role="alert">
            <strong>Engine Check Failed:</strong> {error}
          </div>
        )}

        {!loading && !error && stateInfo.key === 'simulation' && (
          <div className="docker-banner-warning mb-3" role="status">
            <strong>Simulation Mode Active:</strong>{' '}
            {health?.message || 'Docker Engine is running in explicit simulation mode. Real container deployments are disabled.'}
          </div>
        )}

        {!loading && !error && stateInfo.key === 'offline' && (
          <div className="docker-banner-danger mb-3" role="alert">
            <strong>Docker Engine Offline ({health?.status || 'Unavailable'}):</strong>{' '}
            {health?.message || 'Unable to reach the configured Docker daemon.'}
            {health?.errorCode && (
              <span className="ms-2 badge bg-dark">{health.errorCode}</span>
            )}
          </div>
        )}

        {loading && !health ? (
          <div className="text-center py-4">
            <Spinner animation="border" style={{ color: '#b89dff' }} />
            <p className="mt-2 mb-0 small" style={{ color: '#b8a3d9' }}>
              Connecting to Docker Engine...
            </p>
          </div>
        ) : (
          <>
            <div className="row g-3">
              <div className={compact ? 'col-6 col-md-3' : 'col-12 col-sm-6 col-lg-3'}>
                <div className="docker-stat-tile">
                  <div className="docker-stat-label">Availability</div>
                  <div className="docker-stat-value">
                    {health?.isAvailable ? 'Available' : 'Unavailable'}
                  </div>
                  <div className="docker-stat-meta">
                    {health?.isSimulation ? 'Simulated engine' : (health?.status || 'Offline')}
                  </div>
                </div>
              </div>

              <div className={compact ? 'col-6 col-md-3' : 'col-12 col-sm-6 col-lg-3'}>
                <div className="docker-stat-tile">
                  <div className="docker-stat-label">Platform</div>
                  <div className="docker-stat-value" style={{ fontSize: '1.05rem' }}>
                    {osArch}
                  </div>
                  <div className="docker-stat-meta">
                    Server {health?.serverVersion || '—'}
                    {health?.apiVersion ? ` (API ${health.apiVersion})` : ''}
                  </div>
                </div>
              </div>

              <div className={compact ? 'col-6 col-md-3' : 'col-12 col-sm-6 col-lg-3'}>
                <div className="docker-stat-tile">
                  <div className="docker-stat-label">Containers</div>
                  <div className="docker-stat-value" data-testid="docker-container-counts">
                    {typeof runningCount === 'number' || typeof totalContainers === 'number'
                      ? `${formatCount(runningCount)} / ${formatCount(totalContainers)}`
                      : '—'}
                  </div>
                  <div className="docker-stat-meta">
                    Running / Total
                    {!compact && typeof health?.stoppedContainers === 'number'
                      ? ` (${health.stoppedContainers} stopped)`
                      : ''}
                  </div>
                </div>
              </div>

              <div className={compact ? 'col-6 col-md-3' : 'col-12 col-sm-6 col-lg-3'}>
                <div className="docker-stat-tile">
                  <div className="docker-stat-label">Images</div>
                  <div className="docker-stat-value" data-testid="docker-image-count">
                    {formatCount(totalImages)}
                  </div>
                  <div className="docker-stat-meta">Cached on daemon</div>
                </div>
              </div>
            </div>

            {!compact && (
              <div className="docker-card-subtle p-3 mt-4">
                <div className="d-flex align-items-center gap-2 mb-2">
                  <FaServer style={{ color: '#b89dff' }} />
                  <h6 className="mb-0" style={{ color: '#ffffff' }}>
                    Daemon System Information
                  </h6>
                </div>
                <div className="row g-3">
                  <div className="col-md-6">
                    <div className="docker-keyval-row">
                      <span className="docker-keyval-label">Operating System</span>
                      <span className="docker-keyval-value">{systemInfo?.operatingSystem || '—'}</span>
                    </div>
                    <div className="docker-keyval-row">
                      <span className="docker-keyval-label">Kernel Version</span>
                      <span className="docker-keyval-value">{systemInfo?.kernelVersion || '—'}</span>
                    </div>
                    <div className="docker-keyval-row">
                      <span className="docker-keyval-label">CPUs</span>
                      <span className="docker-keyval-value">{formatCount(systemInfo?.cpuCount)}</span>
                    </div>
                  </div>
                  <div className="col-md-6">
                    <div className="docker-keyval-row">
                      <span className="docker-keyval-label">Total Memory</span>
                      <span className="docker-keyval-value">{formatBytes(systemInfo?.totalMemoryBytes)}</span>
                    </div>
                    <div className="docker-keyval-row">
                      <span className="docker-keyval-label">Storage Driver</span>
                      <span className="docker-keyval-value">{systemInfo?.driver || '—'}</span>
                    </div>
                    <div className="docker-keyval-row">
                      <span className="docker-keyval-label">Docker Root Dir</span>
                      <span className="docker-keyval-value">{systemInfo?.dockerRootDir || '—'}</span>
                    </div>
                  </div>
                </div>
                {health?.checkedAt && (
                  <div className="small mt-2 text-end" style={{ color: '#b8a3d9' }}>
                    Last checked: {new Date(health.checkedAt).toLocaleString()}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </Card.Body>
    </Card>
  );
}

export default DockerEngineStatusCard;
