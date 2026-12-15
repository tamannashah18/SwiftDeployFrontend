import React, { useState, useEffect, useCallback } from 'react';
import { Card, Button, Spinner, Alert, Badge, Form } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import {
  FaHeartbeat,
  FaSync,
  FaPlay,
  FaPause,
  FaBell,
  FaBellSlash,
  FaExternalLinkAlt,
  FaCheckCircle,
  FaExclamationTriangle
} from 'react-icons/fa';
import {
  getProjectMonitoring,
  createMonitor,
  updateMonitor,
  triggerMonitorCheck
} from '../api/monitoring';
import {
  HttpStatusBadge,
  UptimeHeartbeatStrip,
  ResponseTimeChart,
  formatDuration
} from './HealthCharts';
import '../css/Monitoring.css';

const ProjectHealthTab = ({ project, latestDeployment }) => {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [hours, setHours] = useState(24);
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [customUrl, setCustomUrl] = useState('');
  const [error, setError] = useState('');

  const projectId = project?.id || project?._id || project?.projectId;
  const fallbackUrl = latestDeployment?.serviceUrl || project?.deploymentUrl || '';

  useEffect(() => {
    if (fallbackUrl && !customUrl) {
      setCustomUrl(fallbackUrl);
    }
  }, [fallbackUrl, customUrl]);

  const loadProjectHealth = useCallback(async (silent = false) => {
    if (!projectId) return;
    try {
      if (!silent) setLoading(true);
      const res = await getProjectMonitoring(projectId, hours);
      setData(res);
      setError('');
    } catch (err) {
      console.error('Failed to load project monitoring:', err);
      setError(err?.message || 'Failed to load health monitoring data');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [projectId, hours]);

  useEffect(() => {
    loadProjectHealth();
  }, [loadProjectHealth]);

  useEffect(() => {
    const interval = setInterval(() => loadProjectHealth(true), 20000);
    return () => clearInterval(interval);
  }, [loadProjectHealth]);

  const handleEnableMonitoring = async (e) => {
    e.preventDefault();
    if (!customUrl) return;
    try {
      setCreating(true);
      await createMonitor({
        projectId,
        repoId: project?.repoId,
        projectName: project?.projectName || 'Deployed Project',
        platform: latestDeployment?.platform || project?.platform || 'custom',
        url: customUrl.trim(),
        checkIntervalSeconds: 60,
        notifyOnDowntime: true
      });
      await loadProjectHealth();
    } catch (err) {
      setError(err?.message || 'Failed to enable health monitoring');
    } finally {
      setCreating(false);
    }
  };

  const handleCheckNow = async (monitorId) => {
    try {
      setCheckingId(monitorId);
      await triggerMonitorCheck(monitorId);
      await loadProjectHealth(true);
    } catch (err) {
      setError(err?.message || 'Failed to run health check');
    } finally {
      setCheckingId(null);
    }
  };

  const handleToggleEnabled = async (m) => {
    try {
      await updateMonitor(m.id, { isEnabled: !m.isEnabled });
      await loadProjectHealth(true);
    } catch (err) {
      setError(err?.message || 'Failed to update monitor');
    }
  };

  const handleToggleNotify = async (m) => {
    try {
      await updateMonitor(m.id, { notifyOnDowntime: !m.notifyOnDowntime });
      await loadProjectHealth(true);
    } catch (err) {
      setError(err?.message || 'Failed to update alert setting');
    }
  };

  if (loading && !data) {
    return (
      <div className="text-center py-5">
        <Spinner animation="border" variant="light" />
        <p className="mt-2" style={{ color: '#b8a3d9' }}>Loading project health metrics...</p>
      </div>
    );
  }

  const monitors = data?.monitors || [];

  return (
    <div className="project-health-tab">
      {error && (
        <Alert variant="danger" dismissible onClose={() => setError('')} className="mb-3">
          {error}
        </Alert>
      )}

      {monitors.length === 0 ? (
        <Card style={{ backgroundColor: '#2d1b4e', border: '1px solid #6c3fb5', borderRadius: '12px' }}>
          <Card.Body className="p-4">
            <div className="d-flex align-items-center gap-2 mb-2">
              <FaHeartbeat size={22} style={{ color: '#f472b6' }} />
              <h5 className="mb-0 text-white">Enable Health Monitoring</h5>
            </div>
            <p style={{ color: '#b8a3d9', fontSize: '0.92rem' }}>
              Monitor this project&apos;s live URL automatically for HTTP errors, latency spikes, and downtime alerts.
            </p>
            <Form onSubmit={handleEnableMonitoring} className="d-flex gap-2 flex-wrap">
              <Form.Control
                type="url"
                required
                placeholder="https://your-deployed-app.com"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                style={{
                  flex: '1 1 280px',
                  backgroundColor: '#1a0033',
                  color: '#fff',
                  borderColor: '#6c3fb5'
                }}
              />
              <Button
                type="submit"
                disabled={creating}
                style={{ backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' }}
              >
                {creating ? 'Starting...' : 'Start Monitoring'}
              </Button>
            </Form>
          </Card.Body>
        </Card>
      ) : (
        <div className="d-flex flex-column gap-4">
          <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
            <div className="btn-group btn-group-sm">
              {[1, 6, 24, 168].map((h) => (
                <Button
                  key={h}
                  variant={hours === h ? 'primary' : 'outline-secondary'}
                  style={hours === h ? { backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' } : { color: '#b8a3d9', borderColor: '#6c3fb5' }}
                  onClick={() => setHours(h)}
                >
                  {h === 168 ? '7d' : `${h}h`}
                </Button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline-light"
              style={{ borderColor: '#6c3fb5' }}
              onClick={() => navigate('/monitoring')}
            >
              Open Global Monitoring Dashboard →
            </Button>
          </div>

          {monitors.map((entry) => {
            const m = entry.monitor;
            const checks = entry.checks || [];
            const incidents = entry.incidents || [];

            return (
              <Card
                key={m.id}
                style={{ backgroundColor: '#2d1b4e', border: '1px solid #6c3fb5', borderRadius: '12px' }}
              >
                <Card.Body className="p-4">
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-3">
                    <div>
                      <div className="d-flex align-items-center gap-2 mb-1">
                        <span className={`monitor-status-dot ${(m.lastStatus || 'pending').toLowerCase()}`} />
                        <h5 className="mb-0 text-white">{m.projectName}</h5>
                        <HttpStatusBadge statusCode={m.lastStatusCode} status={m.lastStatus} />
                        <Badge bg="dark" style={{ border: '1px solid #6c3fb5', textTransform: 'capitalize' }}>
                          {m.platform}
                        </Badge>
                      </div>
                      <a
                        href={m.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#b89dff', fontSize: '0.88rem', textDecoration: 'none' }}
                      >
                        {m.url} <FaExternalLinkAlt size={11} className="ms-1" />
                      </a>
                    </div>

                    <div className="d-flex gap-2">
                      <Button
                        size="sm"
                        style={{ backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' }}
                        disabled={checkingId === m.id}
                        onClick={() => handleCheckNow(m.id)}
                      >
                        {checkingId === m.id ? <Spinner animation="border" size="sm" /> : <><FaSync className="me-1" /> Check Now</>}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline-light"
                        onClick={() => handleToggleEnabled(m)}
                      >
                        {m.isEnabled ? <><FaPause className="me-1" /> Pause</> : <><FaPlay className="me-1" /> Resume</>}
                      </Button>
                      <Button
                        size="sm"
                        variant={m.notifyOnDowntime ? 'outline-info' : 'outline-secondary'}
                        onClick={() => handleToggleNotify(m)}
                        title="Toggle downtime notifications"
                      >
                        {m.notifyOnDowntime ? <FaBell /> : <FaBellSlash />}
                      </Button>
                    </div>
                  </div>

                  {m.lastStatus === 'Down' && (
                    <Alert variant="danger" className="mb-3">
                      <FaExclamationTriangle className="me-2" />
                      <strong>Application Down:</strong> {m.lastErrorMessage || 'Endpoint unreachable'}
                    </Alert>
                  )}

                  <div className="monitor-metrics-row">
                    <div className="monitor-metric-box">
                      <div className="label">Overall Uptime</div>
                      <div className="value" style={{ color: '#10b981' }}>{m.uptimePercentage}%</div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Last Latency</div>
                      <div className="value">{m.lastResponseTimeMs ?? '—'} ms</div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Avg Latency</div>
                      <div className="value">{m.avgResponseTimeMs} ms</div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Checks Passed</div>
                      <div className="value">{m.successfulChecks} / {m.totalChecks}</div>
                    </div>
                  </div>

                  <div className="mb-3">
                    <div className="mb-1" style={{ color: '#b8a3d9', fontSize: '0.82rem' }}>Recent Availability</div>
                    <UptimeHeartbeatStrip checks={checks} maxBars={40} />
                  </div>

                  <ResponseTimeChart checks={checks} height={165} />

                  <div className="mt-3">
                    <h6 style={{ color: '#e9d8fd' }}>Downtime Incidents ({incidents.length})</h6>
                    {incidents.length === 0 ? (
                      <div style={{ color: '#a7f3d0', fontSize: '0.88rem' }}>
                        <FaCheckCircle className="me-2" /> No downtime incidents detected.
                      </div>
                    ) : (
                      <div className="monitor-table-wrap">
                        <table className="monitor-table">
                          <thead>
                            <tr>
                              <th>Status</th>
                              <th>Started</th>
                              <th>Duration</th>
                              <th>Code</th>
                              <th>Reason</th>
                            </tr>
                          </thead>
                          <tbody>
                            {incidents.map((inc) => (
                              <tr key={inc.id}>
                                <td>
                                  <Badge bg={inc.isResolved ? 'success' : 'danger'}>
                                    {inc.isResolved ? 'Resolved' : 'Ongoing'}
                                  </Badge>
                                </td>
                                <td>{new Date(inc.startedAt).toLocaleString()}</td>
                                <td>{formatDuration(inc.durationSeconds)}</td>
                                <td>{inc.statusCode > 0 ? inc.statusCode : 'ERR'}</td>
                                <td>{inc.reason}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </Card.Body>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ProjectHealthTab;
