import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Button, Badge, Modal, Form, Spinner, Alert } from 'react-bootstrap';
import {
  FaHeartbeat,
  FaSync,
  FaPlus,
  FaPlay,
  FaPause,
  FaTrash,
  FaExternalLinkAlt,
  FaCog,
  FaBell,
  FaBellSlash,
  FaExclamationTriangle,
  FaCheckCircle
} from 'react-icons/fa';
import { NavigationBar } from '../Components/NavigationBar';
import {
  getMonitoringOverview,
  getMonitorDetails,
  createMonitor,
  updateMonitor,
  triggerMonitorCheck,
  syncMonitoredApps,
  deleteMonitor
} from '../api/monitoring';
import {
  HttpStatusBadge,
  UptimeHeartbeatStrip,
  ResponseTimeChart,
  formatDuration
} from '../Components/HealthCharts';
import { useDeploymentNotifications } from '../hooks/useDeploymentNotifications';
import '../css/Monitoring.css';

function Monitoring() {
  const [overview, setOverview] = useState(null);
  const [selectedMonitorId, setSelectedMonitorId] = useState(null);
  const [monitorDetail, setMonitorDetail] = useState(null);
  const [hours, setHours] = useState(24);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [checkingId, setCheckingId] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Add / Edit Modal
  const [showModal, setShowModal] = useState(false);
  const [editingMonitor, setEditingMonitor] = useState(null);
  const [formState, setFormState] = useState({
    projectName: '',
    platform: 'custom',
    url: '',
    checkIntervalSeconds: 60,
    notifyOnDowntime: true
  });
  const [savingForm, setSavingForm] = useState(false);

  const userId = (() => {
    try {
      const u = JSON.parse(localStorage.getItem('user'));
      return u?.id || u?.Id || u?._id;
    } catch {
      return null;
    }
  })();

  const { notifications } = useDeploymentNotifications(userId);
  const prevAlertCount = useRef(0);

  const loadOverview = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const data = await getMonitoringOverview();
      setOverview(data);
      setError('');
      setSelectedMonitorId((prev) => {
        if (prev && data?.monitors?.some((m) => m.id === prev)) return prev;
        return data?.monitors?.[0]?.id || null;
      });
    } catch (err) {
      console.error('Failed to load monitoring overview:', err);
      setError(err?.message || 'Failed to load application monitoring data');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (monitorId, windowHours, silent = false) => {
    if (!monitorId) {
      setMonitorDetail(null);
      return;
    }
    try {
      if (!silent) setDetailLoading(true);
      const data = await getMonitorDetails(monitorId, windowHours);
      setMonitorDetail(data);
    } catch (err) {
      console.error('Failed to load monitor details:', err);
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (selectedMonitorId) {
      loadDetail(selectedMonitorId, hours);
    } else {
      setMonitorDetail(null);
    }
  }, [selectedMonitorId, hours, loadDetail]);

  // Auto-refresh every 20 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      loadOverview(true);
      if (selectedMonitorId) loadDetail(selectedMonitorId, hours, true);
    }, 20000);
    return () => clearInterval(interval);
  }, [loadOverview, loadDetail, selectedMonitorId, hours]);

  // Immediately refresh when a SignalR AppHealthAlert arrives
  useEffect(() => {
    const healthAlerts = notifications.filter((n) => n.type === 'health');
    if (healthAlerts.length > prevAlertCount.current) {
      prevAlertCount.current = healthAlerts.length;
      loadOverview(true);
      if (selectedMonitorId) loadDetail(selectedMonitorId, hours, true);
    }
  }, [notifications, loadOverview, loadDetail, selectedMonitorId, hours]);

  const handleSync = async () => {
    try {
      setSyncing(true);
      const data = await syncMonitoredApps();
      setOverview(data);
      if (selectedMonitorId) await loadDetail(selectedMonitorId, hours, true);
    } catch (err) {
      setError(err?.message || 'Failed to sync deployed apps');
    } finally {
      setSyncing(false);
    }
  };

  const handleCheckNow = async (monitorId) => {
    try {
      setCheckingId(monitorId);
      await triggerMonitorCheck(monitorId);
      await loadOverview(true);
      if (selectedMonitorId === monitorId) {
        await loadDetail(monitorId, hours, true);
      }
    } catch (err) {
      setError(err?.message || 'Health check trigger failed');
    } finally {
      setCheckingId(null);
    }
  };

  const handleToggleEnabled = async (monitor) => {
    try {
      await updateMonitor(monitor.id, { isEnabled: !monitor.isEnabled });
      await loadOverview(true);
      if (selectedMonitorId === monitor.id) {
        await loadDetail(monitor.id, hours, true);
      }
    } catch (err) {
      setError(err?.message || 'Failed to update monitor state');
    }
  };

  const handleToggleNotify = async (monitor) => {
    try {
      await updateMonitor(monitor.id, { notifyOnDowntime: !monitor.notifyOnDowntime });
      await loadOverview(true);
      if (selectedMonitorId === monitor.id) {
        await loadDetail(monitor.id, hours, true);
      }
    } catch (err) {
      setError(err?.message || 'Failed to update notification setting');
    }
  };

  const handleDelete = async (monitorId) => {
    if (!window.confirm('Remove this endpoint from health monitoring?')) return;
    try {
      await deleteMonitor(monitorId);
      if (selectedMonitorId === monitorId) setSelectedMonitorId(null);
      await loadOverview(true);
    } catch (err) {
      setError(err?.message || 'Failed to delete monitor');
    }
  };

  const openAddModal = () => {
    setEditingMonitor(null);
    setFormState({
      projectName: '',
      platform: 'custom',
      url: '',
      checkIntervalSeconds: 60,
      notifyOnDowntime: true
    });
    setShowModal(true);
  };

  const openEditModal = (monitor) => {
    setEditingMonitor(monitor);
    setFormState({
      projectName: monitor.projectName || '',
      platform: monitor.platform || 'custom',
      url: monitor.url || '',
      checkIntervalSeconds: monitor.checkIntervalSeconds || 60,
      notifyOnDowntime: monitor.notifyOnDowntime !== false
    });
    setShowModal(true);
  };

  const handleSaveMonitor = async (e) => {
    e.preventDefault();
    try {
      setSavingForm(true);
      if (editingMonitor) {
        await updateMonitor(editingMonitor.id, {
          projectName: formState.projectName,
          url: formState.url,
          checkIntervalSeconds: Number(formState.checkIntervalSeconds),
          notifyOnDowntime: formState.notifyOnDowntime
        });
      } else {
        const created = await createMonitor({
          projectName: formState.projectName,
          platform: formState.platform,
          url: formState.url,
          checkIntervalSeconds: Number(formState.checkIntervalSeconds),
          notifyOnDowntime: formState.notifyOnDowntime
        });
        if (created?.id) setSelectedMonitorId(created.id);
      }
      setShowModal(false);
      await loadOverview(true);
      if (editingMonitor) await loadDetail(editingMonitor.id, hours, true);
    } catch (err) {
      setError(err?.message || 'Failed to save monitor');
    } finally {
      setSavingForm(false);
    }
  };

  const monitors = overview?.monitors || [];
  const summary = overview?.summary || {
    totalMonitors: 0,
    upCount: 0,
    downCount: 0,
    pendingCount: 0,
    pausedCount: 0,
    overallUptimePercentage: 100,
    avgResponseTimeMs: 0,
    activeIncidentsCount: 0
  };

  const filteredMonitors = monitors.filter((m) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      !q ||
      (m.projectName || '').toLowerCase().includes(q) ||
      (m.url || '').toLowerCase().includes(q) ||
      (m.platform || '').toLowerCase().includes(q);

    const status = (m.lastStatus || 'Pending').toUpperCase();
    const matchesStatus = statusFilter === 'ALL' || status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  const detailMonitor = monitorDetail?.monitor;
  const detailChecks = monitorDetail?.checks || [];
  const detailIncidents = monitorDetail?.incidents || [];

  return (
    <div className="monitoring-page">
      <NavigationBar />

      <div className="monitoring-main">
        <div className="monitoring-header">
          <div>
            <h2>
              <FaHeartbeat style={{ color: '#f472b6' }} />
              Application Monitoring &amp; Health Checks
            </h2>
            <p className="monitoring-subtitle">
              Periodic HTTP checks, response time telemetry, uptime statistics, and instant downtime alerts.
            </p>
          </div>
          <div className="d-flex gap-2 flex-wrap">
            <Button
              variant="outline-light"
              onClick={handleSync}
              disabled={syncing}
              style={{ borderColor: '#6c3fb5' }}
            >
              <FaSync className={`me-2 ${syncing ? 'fa-spin' : ''}`} />
              {syncing ? 'Syncing & Checking...' : 'Sync Deployed Apps'}
            </Button>
            <Button
              variant="primary"
              onClick={openAddModal}
              style={{ backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' }}
            >
              <FaPlus className="me-2" /> Add Endpoint Monitor
            </Button>
          </div>
        </div>

        {error && (
          <Alert variant="danger" dismissible onClose={() => setError('')} className="mb-4">
            {error}
          </Alert>
        )}

        {/* KPI Summary Cards */}
        <div className="monitoring-kpi-grid">
          <div className="monitoring-kpi-card">
            <div className="monitoring-kpi-label">Monitored Apps</div>
            <div className="monitoring-kpi-value">{summary.totalMonitors}</div>
          </div>
          <div className="monitoring-kpi-card">
            <div className="monitoring-kpi-label">Operational (Up)</div>
            <div className="monitoring-kpi-value" style={{ color: '#10b981' }}>
              {summary.upCount}
            </div>
          </div>
          <div className="monitoring-kpi-card">
            <div className="monitoring-kpi-label">Downtime Alerts</div>
            <div
              className="monitoring-kpi-value"
              style={{ color: summary.downCount > 0 ? '#ef4444' : '#ffffff' }}
            >
              {summary.downCount}
            </div>
          </div>
          <div className="monitoring-kpi-card">
            <div className="monitoring-kpi-label">Overall Uptime</div>
            <div className="monitoring-kpi-value" style={{ color: '#a78bfa' }}>
              {summary.overallUptimePercentage}%
            </div>
          </div>
          <div className="monitoring-kpi-card">
            <div className="monitoring-kpi-label">Avg Response Time</div>
            <div className="monitoring-kpi-value">{summary.avgResponseTimeMs} ms</div>
          </div>
        </div>

        {/* Toolbar */}
        <div className="monitoring-toolbar">
          <input
            type="text"
            className="form-control"
            placeholder="Search by project name, URL, or platform..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              flex: '1 1 240px',
              backgroundColor: '#1a0033',
              color: '#fff',
              border: '1px solid #6c3fb5'
            }}
          />
          <select
            className="form-control"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              width: '180px',
              backgroundColor: '#1a0033',
              color: '#fff',
              border: '1px solid #6c3fb5'
            }}
          >
            <option value="ALL">All Statuses</option>
            <option value="UP">Operational (Up)</option>
            <option value="DOWN">Down</option>
            <option value="PENDING">Pending</option>
            <option value="PAUSED">Paused</option>
          </select>
        </div>

        {loading ? (
          <div className="text-center py-5">
            <Spinner animation="border" variant="light" />
            <p className="mt-3" style={{ color: '#b8a3d9' }}>Loading health monitors...</p>
          </div>
        ) : filteredMonitors.length === 0 ? (
          <div className="monitor-detail-panel text-center py-5">
            <FaHeartbeat size={42} style={{ color: '#b8a3d9', opacity: 0.4, marginBottom: '1rem' }} />
            <h5>No Monitored Applications Found</h5>
            <p style={{ color: '#b8a3d9', maxWidth: 460, margin: '0.5rem auto 1.25rem' }}>
              Deploy an application with a live URL or click &ldquo;Sync Deployed Apps&rdquo; or &ldquo;Add Endpoint Monitor&rdquo; to start tracking uptime and response times.
            </p>
            <div className="d-flex justify-content-center gap-2">
              <Button variant="outline-light" onClick={handleSync}>Sync Deployed Apps</Button>
              <Button
                variant="primary"
                onClick={openAddModal}
                style={{ backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' }}
              >
                + Add Endpoint Monitor
              </Button>
            </div>
          </div>
        ) : (
          <div className="monitoring-layout">
            {/* Left List */}
            <div className="monitor-list">
              {filteredMonitors.map((m) => {
                const statusLower = (m.lastStatus || 'pending').toLowerCase();
                const isSelected = m.id === selectedMonitorId;

                return (
                  <div
                    key={m.id}
                    className={`monitor-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedMonitorId(m.id)}
                  >
                    <div className="monitor-card-top">
                      <div className="d-flex align-items-center gap-2" style={{ minWidth: 0 }}>
                        <span className={`monitor-status-dot ${statusLower}`} />
                        <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {m.projectName}
                        </strong>
                      </div>
                      <HttpStatusBadge statusCode={m.lastStatusCode} status={m.lastStatus} />
                    </div>

                    <div
                      style={{
                        color: '#b8a3d9',
                        fontSize: '0.8rem',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        marginBottom: '0.6rem'
                      }}
                    >
                      {m.url}
                    </div>

                    <div className="d-flex justify-content-between align-items-center mb-2" style={{ fontSize: '0.82rem' }}>
                      <span style={{ color: '#e9d8fd' }}>
                        Uptime: <strong>{m.uptimePercentage}%</strong>
                      </span>
                      <span style={{ color: '#b8a3d9' }}>
                        {m.lastResponseTimeMs !== null && m.lastResponseTimeMs !== undefined
                          ? `${m.lastResponseTimeMs} ms`
                          : '—'}
                      </span>
                      <Badge bg="dark" style={{ border: '1px solid #6c3fb5', textTransform: 'capitalize' }}>
                        {m.platform}
                      </Badge>
                    </div>

                    <UptimeHeartbeatStrip checks={m.recentChecks || []} maxBars={20} />
                  </div>
                );
              })}
            </div>

            {/* Right Inspector */}
            <div className="monitor-detail-panel">
              {detailLoading && !detailMonitor ? (
                <div className="text-center py-5">
                  <Spinner animation="border" variant="light" />
                </div>
              ) : detailMonitor ? (
                <>
                  <div className="d-flex justify-content-between align-items-start flex-wrap gap-3 mb-3">
                    <div>
                      <div className="d-flex align-items-center gap-2 mb-1">
                        <span className={`monitor-status-dot ${(detailMonitor.lastStatus || 'pending').toLowerCase()}`} />
                        <h4 className="mb-0">{detailMonitor.projectName}</h4>
                        <HttpStatusBadge
                          statusCode={detailMonitor.lastStatusCode}
                          status={detailMonitor.lastStatus}
                        />
                      </div>
                      <a
                        href={detailMonitor.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#b89dff', fontSize: '0.9rem', textDecoration: 'none' }}
                      >
                        {detailMonitor.url} <FaExternalLinkAlt size={11} className="ms-1" />
                      </a>
                    </div>

                    <div className="d-flex gap-2 flex-wrap">
                      <Button
                        size="sm"
                        variant="primary"
                        style={{ backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' }}
                        disabled={checkingId === detailMonitor.id}
                        onClick={() => handleCheckNow(detailMonitor.id)}
                      >
                        {checkingId === detailMonitor.id ? (
                          <Spinner animation="border" size="sm" />
                        ) : (
                          <>
                            <FaSync className="me-1" /> Check Now
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline-light"
                        onClick={() => handleToggleEnabled(detailMonitor)}
                        title={detailMonitor.isEnabled ? 'Pause checks' : 'Resume checks'}
                      >
                        {detailMonitor.isEnabled ? <><FaPause className="me-1" /> Pause</> : <><FaPlay className="me-1" /> Resume</>}
                      </Button>
                      <Button
                        size="sm"
                        variant={detailMonitor.notifyOnDowntime ? 'outline-info' : 'outline-secondary'}
                        onClick={() => handleToggleNotify(detailMonitor)}
                        title="Toggle downtime email & toast notifications"
                      >
                        {detailMonitor.notifyOnDowntime ? <FaBell /> : <FaBellSlash />}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline-light"
                        onClick={() => openEditModal(detailMonitor)}
                        title="Configure monitor"
                      >
                        <FaCog />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline-danger"
                        onClick={() => handleDelete(detailMonitor.id)}
                        title="Remove monitor"
                      >
                        <FaTrash />
                      </Button>
                    </div>
                  </div>

                  {detailMonitor.lastStatus === 'Down' && (
                    <Alert variant="danger" className="mb-3">
                      <FaExclamationTriangle className="me-2" />
                      <strong>Downtime Detected:</strong> {detailMonitor.lastErrorMessage || 'Endpoint failed health check'}
                    </Alert>
                  )}

                  {/* Metrics Row */}
                  <div className="monitor-metrics-row">
                    <div className="monitor-metric-box">
                      <div className="label">Overall Uptime</div>
                      <div className="value" style={{ color: '#10b981' }}>
                        {detailMonitor.uptimePercentage}%
                      </div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">{hours}h Uptime</div>
                      <div className="value">{detailMonitor.uptimeWindowPercentage}%</div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Last Latency</div>
                      <div className="value">
                        {detailMonitor.lastResponseTimeMs !== null && detailMonitor.lastResponseTimeMs !== undefined
                          ? `${detailMonitor.lastResponseTimeMs} ms`
                          : '—'}
                      </div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Avg Latency</div>
                      <div className="value">{detailMonitor.avgResponseTimeMs} ms</div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Checks (Pass / Total)</div>
                      <div className="value">
                        {detailMonitor.successfulChecks} / {detailMonitor.totalChecks}
                      </div>
                    </div>
                    <div className="monitor-metric-box">
                      <div className="label">Interval</div>
                      <div className="value">{detailMonitor.checkIntervalSeconds}s</div>
                    </div>
                  </div>

                  {/* Chart Header + Timeframe */}
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <h6 className="mb-0" style={{ color: '#e9d8fd' }}>
                      Response Time (ms) &amp; Availability
                    </h6>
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
                  </div>

                  <ResponseTimeChart checks={detailChecks} />

                  {/* Downtime Incidents */}
                  <h6 className="mt-4 mb-2" style={{ color: '#e9d8fd' }}>
                    Downtime Incidents ({detailIncidents.length})
                  </h6>
                  {detailIncidents.length === 0 ? (
                    <div
                      className="p-3 mb-3"
                      style={{
                        background: 'rgba(16, 185, 129, 0.08)',
                        border: '1px solid rgba(16, 185, 129, 0.35)',
                        borderRadius: '8px',
                        color: '#a7f3d0',
                        fontSize: '0.88rem'
                      }}
                    >
                      <FaCheckCircle className="me-2" />
                      No downtime incidents recorded for this endpoint.
                    </div>
                  ) : (
                    <div className="monitor-table-wrap mb-3">
                      <table className="monitor-table">
                        <thead>
                          <tr>
                            <th>Status</th>
                            <th>Started</th>
                            <th>Resolved</th>
                            <th>Duration</th>
                            <th>Code</th>
                            <th>Reason</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detailIncidents.map((inc) => (
                            <tr key={inc.id}>
                              <td>
                                <Badge bg={inc.isResolved ? 'success' : 'danger'}>
                                  {inc.isResolved ? 'Resolved' : 'Ongoing'}
                                </Badge>
                              </td>
                              <td>{new Date(inc.startedAt).toLocaleString()}</td>
                              <td>{inc.resolvedAt ? new Date(inc.resolvedAt).toLocaleString() : '—'}</td>
                              <td>{formatDuration(inc.durationSeconds)}</td>
                              <td>{inc.statusCode > 0 ? inc.statusCode : 'ERR'}</td>
                              <td style={{ maxWidth: 240, wordBreak: 'break-word' }}>{inc.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Recent Health Check Logs */}
                  <h6 className="mt-3 mb-2" style={{ color: '#e9d8fd' }}>
                    Recent Health Checks (Latest {Math.min(detailChecks.length, 30)})
                  </h6>
                  <div className="monitor-table-wrap">
                    <table className="monitor-table">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>State</th>
                          <th>HTTP Code</th>
                          <th>Response Time</th>
                          <th>Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...detailChecks].reverse().slice(0, 30).map((c) => (
                          <tr key={c.id}>
                            <td>{new Date(c.checkedAt).toLocaleString()}</td>
                            <td>
                              <Badge bg={c.isUp ? 'success' : 'danger'}>
                                {c.isUp ? 'UP' : 'DOWN'}
                              </Badge>
                            </td>
                            <td>{c.statusCode > 0 ? c.statusCode : 'Timeout / ERR'}</td>
                            <td>{c.responseTimeMs} ms</td>
                            <td style={{ color: c.errorMessage ? '#fca5a5' : '#b8a3d9' }}>
                              {c.errorMessage || 'OK'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="text-center py-5" style={{ color: '#b8a3d9' }}>
                  Select a monitored application to view detailed health metrics.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Monitor Modal */}
      <Modal show={showModal} onHide={() => setShowModal(false)} centered contentClassName="bg-dark text-light border-secondary">
        <Modal.Header closeButton closeVariant="white" style={{ backgroundColor: '#2d1b4e', borderColor: '#6c3fb5' }}>
          <Modal.Title>{editingMonitor ? 'Edit Endpoint Monitor' : 'Add Endpoint Monitor'}</Modal.Title>
        </Modal.Header>
        <Form onSubmit={handleSaveMonitor}>
          <Modal.Body style={{ backgroundColor: '#1a0033' }}>
            <Form.Group className="mb-3">
              <Form.Label>Application Name</Form.Label>
              <Form.Control
                type="text"
                required
                placeholder="e.g. SwiftDeploy Frontend"
                value={formState.projectName}
                onChange={(e) => setFormState((p) => ({ ...p, projectName: e.target.value }))}
                style={{ backgroundColor: '#2d1b4e', color: '#fff', borderColor: '#6c3fb5' }}
              />
            </Form.Group>

            <Form.Group className="mb-3">
              <Form.Label>Endpoint URL</Form.Label>
              <Form.Control
                type="url"
                required
                placeholder="https://my-app.vercel.app"
                value={formState.url}
                onChange={(e) => setFormState((p) => ({ ...p, url: e.target.value }))}
                style={{ backgroundColor: '#2d1b4e', color: '#fff', borderColor: '#6c3fb5' }}
              />
            </Form.Group>

            {!editingMonitor && (
              <Form.Group className="mb-3">
                <Form.Label>Platform</Form.Label>
                <Form.Select
                  value={formState.platform}
                  onChange={(e) => setFormState((p) => ({ ...p, platform: e.target.value }))}
                  style={{ backgroundColor: '#2d1b4e', color: '#fff', borderColor: '#6c3fb5' }}
                >
                  <option value="custom">Custom URL</option>
                  <option value="vercel">Vercel</option>
                  <option value="netlify">Netlify</option>
                  <option value="cloudflare">Cloudflare Pages</option>
                  <option value="githubpages">GitHub Pages</option>
                  <option value="render">Render</option>
                  <option value="railway">Railway</option>
                  <option value="aws">AWS</option>
                  <option value="gcp">GCP</option>
                  <option value="azure">Azure</option>
                </Form.Select>
              </Form.Group>
            )}

            <Form.Group className="mb-3">
              <Form.Label>Check Interval</Form.Label>
              <Form.Select
                value={formState.checkIntervalSeconds}
                onChange={(e) => setFormState((p) => ({ ...p, checkIntervalSeconds: Number(e.target.value) }))}
                style={{ backgroundColor: '#2d1b4e', color: '#fff', borderColor: '#6c3fb5' }}
              >
                <option value={30}>Every 30 seconds</option>
                <option value={60}>Every 1 minute</option>
                <option value={300}>Every 5 minutes</option>
                <option value={900}>Every 15 minutes</option>
              </Form.Select>
            </Form.Group>

            <Form.Check
              type="switch"
              id="notify-downtime-switch"
              label="Send email & real-time toast alerts when application goes down"
              checked={formState.notifyOnDowntime}
              onChange={(e) => setFormState((p) => ({ ...p, notifyOnDowntime: e.target.checked }))}
            />
          </Modal.Body>
          <Modal.Footer style={{ backgroundColor: '#2d1b4e', borderColor: '#6c3fb5' }}>
            <Button variant="secondary" onClick={() => setShowModal(false)}>Cancel</Button>
            <Button
              type="submit"
              disabled={savingForm}
              style={{ backgroundColor: '#6c3fb5', borderColor: '#6c3fb5' }}
            >
              {savingForm ? 'Saving...' : editingMonitor ? 'Save Changes' : 'Create & Check Now'}
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>
    </div>
  );
}

export default Monitoring;
