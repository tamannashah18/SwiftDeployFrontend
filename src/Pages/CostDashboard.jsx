import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Card,
  Button,
  Table,
  ProgressBar,
  Spinner,
  Alert,
  Form,
  Row,
  Col,
} from 'react-bootstrap';
import {
  FaChartPie,
  FaCalculator,
  FaExclamationTriangle,
  FaExternalLinkAlt,
  FaShieldAlt,
  FaSync,
  FaDatabase,
  FaRocket,
} from 'react-icons/fa';
import '../css/CostEstimation.css';
import { NavigationBar } from '../Components/NavigationBar';
import TrafficAssumptionsBar from '../Components/CostEstimation/TrafficAssumptionsBar';
import CostComparisonTable from '../Components/CostEstimation/CostComparisonTable';
import CostBreakdownCard from '../Components/CostEstimation/CostBreakdownCard';
import {
  getAccountCostOverview,
  comparePlatformsCost,
  getDefaultStarterAssumptions,
  formatCostRange,
  toInrText,
} from '../api/costEstimation';

export const CostDashboard = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('account'); // 'account' | 'simulator'

  // Account Overview State
  const [accountAssumptions, setAccountAssumptions] = useState(() =>
    getDefaultStarterAssumptions()
  );
  const [overview, setOverview] = useState(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState('');

  // What-If Simulator State
  const [simAssumptions, setSimAssumptions] = useState(() => getDefaultStarterAssumptions());
  const [simWorkload, setSimWorkload] = useState('static');
  const [simRegion, setSimRegion] = useState('us-central1');
  const [simPrivateRepo, setSimPrivateRepo] = useState(false);
  const [simSizeMb, setSimSizeMb] = useState(15);
  const [simEstimates, setSimEstimates] = useState([]);
  const [simSelectedPlatform, setSimSelectedPlatform] = useState('cloudflare');
  const [loadingSim, setLoadingSim] = useState(false);

  const loadOverview = async (assumptionsToUse = accountAssumptions) => {
    setLoadingOverview(true);
    setOverviewError('');
    try {
      const data = await getAccountCostOverview(assumptionsToUse);
      setOverview(data);
    } catch (err) {
      console.error('Failed to load account cost overview:', err);
      setOverviewError(err.message || 'Unable to load account cost overview.');
    } finally {
      setLoadingOverview(false);
    }
  };

  useEffect(() => {
    if (activeTab !== 'account') return;
    const timer = setTimeout(() => {
      loadOverview(accountAssumptions);
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, accountAssumptions]);

  useEffect(() => {
    if (activeTab !== 'simulator') return;
    const timer = setTimeout(async () => {
      setLoadingSim(true);
      try {
        const isDb = simWorkload === 'database';
        const list = await comparePlatformsCost({
          workloadType: simWorkload,
          framework:
            simWorkload === 'ssr'
              ? 'nextjs'
              : simWorkload === 'backend'
              ? 'python'
              : simWorkload === 'database'
              ? 'postgresql'
              : 'react',
          region: simRegion,
          isPrivateRepo: simPrivateRepo,
          repoSizeMb: isDb ? 5 : simSizeMb,
          sqlFileSizeBytes: isDb ? Math.round(simSizeMb * 1024 * 1024) : null,
          platforms: isDb ? ['neon', 'railway'] : null,
          assumptions: simAssumptions,
        });
        const arr = Array.isArray(list) ? list : [];
        setSimEstimates(arr);
        if (arr.length > 0) {
          const stillExists = arr.some(
            (e) => e.platform.toLowerCase() === (simSelectedPlatform || '').toLowerCase()
          );
          if (!stillExists) {
            const firstSupported = arr.find((e) => e.supportedForWorkload !== false) || arr[0];
            setSimSelectedPlatform(firstSupported.platform);
          }
        }
      } catch (err) {
        console.warn('Simulator comparison failed:', err);
      } finally {
        setLoadingSim(false);
      }
    }, 220);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, simWorkload, simRegion, simPrivateRepo, simSizeMb, simAssumptions]);

  const activeSimEstimate =
    simEstimates.find(
      (e) => e.platform?.toLowerCase() === (simSelectedPlatform || '').toLowerCase()
    ) || simEstimates[0];

  const totalTracked =
    (overview?.totalTrackedProjects || 0) + (overview?.totalTrackedDatabases || 0);

  return (
    <div className="cost-dashboard-page sd-cost-scope">
      <NavigationBar />

      <div className="cost-dashboard-main">
        <div className="cost-dashboard-inner">
          {/* Page Header */}
          <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
            <div>
              <h2 className="mb-1" style={{ color: '#ffffff', fontWeight: 700 }}>
                Cost & Free-Tier Intelligence
              </h2>
              <p className="mb-0" style={{ color: '#b8a3d9', fontSize: '0.9rem' }}>
                Track monthly free-tier consumption, shared provider pools, and estimated cloud bills in INR (₹) across all deployed projects & databases
                {overview?.catalogVerifiedAt && (
                  <span className="ms-2" style={{ color: '#9ca3af', fontSize: '0.8rem' }}>
                    • Verified {overview.catalogVerifiedAt}
                  </span>
                )}
              </p>
            </div>

            <div className="d-flex gap-2 flex-wrap">
              <Button
                variant={activeTab === 'account' ? 'primary' : 'outline-light'}
                onClick={() => setActiveTab('account')}
                style={
                  activeTab === 'account'
                    ? { backgroundColor: '#6c3fb5', borderColor: '#b89dff' }
                    : { borderColor: '#6c3fb5', color: '#e0d6ff' }
                }
              >
                <FaChartPie className="me-2" />
                Account Cost & Quotas
              </Button>
              <Button
                variant={activeTab === 'simulator' ? 'primary' : 'outline-light'}
                onClick={() => setActiveTab('simulator')}
                style={
                  activeTab === 'simulator'
                    ? { backgroundColor: '#6c3fb5', borderColor: '#b89dff' }
                    : { borderColor: '#6c3fb5', color: '#e0d6ff' }
                }
              >
                <FaCalculator className="me-2" />
                What-If Cost Simulator
              </Button>
            </div>
          </div>

          {/* ================================================================
              TAB 1: ACCOUNT COST & SHARED PROVIDER QUOTA POOLS
             ================================================================ */}
          {activeTab === 'account' && (
            <div>
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                <span style={{ color: '#e0d6ff', fontSize: '0.85rem' }}>
                  Default traffic assumptions for projects without custom saved traffic profiles:
                </span>
                <Button
                  size="sm"
                  variant="outline-light"
                  onClick={() => loadOverview(accountAssumptions)}
                  disabled={loadingOverview}
                  style={{ borderColor: '#6c3fb5', color: '#e0d6ff', fontSize: '0.8rem' }}
                >
                  <FaSync className="me-1" /> Refresh Telemetry
                </Button>
              </div>

              <TrafficAssumptionsBar
                assumptions={accountAssumptions}
                onChange={setAccountAssumptions}
              />

              {overviewError && (
                <Alert variant="danger" className="mb-3">
                  {overviewError}
                </Alert>
              )}

              {loadingOverview ? (
                <div className="text-center py-5">
                  <Spinner animation="border" style={{ color: '#b89dff' }} />
                  <p className="mt-3" style={{ color: '#b8a3d9' }}>
                    Aggregating monthly deployments, database instances, and shared provider quotas...
                  </p>
                </div>
              ) : (
                overview && (
                  <>
                    {/* KPI Summary Cards */}
                    <Row className="g-3 mb-4">
                      <Col md={3} sm={6}>
                        <Card
                          style={{
                            border: '1px solid #6c3fb5',
                            borderRadius: '12px',
                          }}
                          className="h-100"
                        >
                          <Card.Body className="p-3">
                            <div
                              style={{
                                color: '#b8a3d9',
                                fontSize: '0.76rem',
                                textTransform: 'uppercase',
                                fontWeight: 600,
                              }}
                            >
                              Est. Total Monthly Cost
                            </div>
                            <div
                              style={{
                                color:
                                  (overview.totalEstimatedMonthlyUsdMax || 0) < 0.05
                                    ? '#4ade80'
                                    : '#fbbf24',
                                fontSize: '1.45rem',
                                fontWeight: 700,
                                marginTop: '4px',
                              }}
                            >
                              {formatCostRange(
                                overview.totalEstimatedMonthlyUsdMin,
                                overview.totalEstimatedMonthlyUsdMax
                              )}
                            </div>
                            <div style={{ color: '#9ca3af', fontSize: '0.76rem', marginTop: '4px' }}>
                              Approximate across {totalTracked} active resource(s)
                            </div>
                          </Card.Body>
                        </Card>
                      </Col>

                      <Col md={3} sm={6}>
                        <Card
                          style={{
                            border: '1px solid #6c3fb5',
                            borderRadius: '12px',
                          }}
                          className="h-100"
                        >
                          <Card.Body className="p-3">
                            <div
                              style={{
                                color: '#b8a3d9',
                                fontSize: '0.76rem',
                                textTransform: 'uppercase',
                                fontWeight: 600,
                              }}
                            >
                              Within Free Tier
                            </div>
                            <div
                              style={{
                                color: '#4ade80',
                                fontSize: '1.45rem',
                                fontWeight: 700,
                                marginTop: '4px',
                              }}
                            >
                              {overview.projectsWithinFreeTier} / {totalTracked}
                            </div>
                            <div style={{ color: '#9ca3af', fontSize: '0.76rem', marginTop: '4px' }}>
                              ₹0 / mo projected under current usage
                            </div>
                          </Card.Body>
                        </Card>
                      </Col>

                      <Col md={3} sm={6}>
                        <Card
                          style={{
                            border: '1px solid #6c3fb5',
                            borderRadius: '12px',
                          }}
                          className="h-100"
                        >
                          <Card.Body className="p-3">
                            <div
                              style={{
                                color: '#b8a3d9',
                                fontSize: '0.76rem',
                                textTransform: 'uppercase',
                                fontWeight: 600,
                              }}
                            >
                              Near Limit / Paid Tier
                            </div>
                            <div
                              style={{
                                color:
                                  overview.projectsAtRiskOrPaid > 0 ? '#fbbf24' : '#e0d6ff',
                                fontSize: '1.45rem',
                                fontWeight: 700,
                                marginTop: '4px',
                              }}
                            >
                              {overview.projectsAtRiskOrPaid}
                            </div>
                            <div style={{ color: '#9ca3af', fontSize: '0.76rem', marginTop: '4px' }}>
                              ≥75% free quota or requires paid plan
                            </div>
                          </Card.Body>
                        </Card>
                      </Col>

                      <Col md={3} sm={6}>
                        <Card
                          style={{
                            border: '1px solid #6c3fb5',
                            borderRadius: '12px',
                          }}
                          className="h-100"
                        >
                          <Card.Body className="p-3">
                            <div
                              style={{
                                color: '#b8a3d9',
                                fontSize: '0.76rem',
                                textTransform: 'uppercase',
                                fontWeight: 600,
                              }}
                            >
                              Deploys This Month
                            </div>
                            <div
                              style={{
                                color: '#ffffff',
                                fontSize: '1.45rem',
                                fontWeight: 700,
                                marginTop: '4px',
                              }}
                            >
                              {overview.totalDeploysThisMonth}
                            </div>
                            <div style={{ color: '#9ca3af', fontSize: '0.76rem', marginTop: '4px' }}>
                              {overview.totalTrackedProjects} app(s) • {overview.totalTrackedDatabases} DB(s)
                            </div>
                          </Card.Body>
                        </Card>
                      </Col>
                    </Row>

                    {/* Account-Wide Shared Pool Warnings */}
                    {overview.accountWarnings?.length > 0 && (
                      <div className="mb-4">
                        {overview.accountWarnings.map((w, idx) => (
                          <Alert
                            key={idx}
                            variant={w.severity === 'critical' ? 'danger' : 'warning'}
                            className="py-2 px-3 mb-2"
                          >
                            <FaExclamationTriangle className="me-2" />
                            <strong>{toInrText(w.title)}:</strong> {toInrText(w.message)}
                          </Alert>
                        ))}
                      </div>
                    )}

                    {/* Shared Provider Quota Pools */}
                    {overview.providerPools?.length > 0 && (
                      <div className="mb-4">
                        <h5 className="mb-3" style={{ color: '#ffffff', fontWeight: 600 }}>
                          Shared Provider Account Quota Pools
                        </h5>
                        <Row className="g-3">
                          {overview.providerPools.map((pool) => {
                            const util = Math.min(
                              100,
                              Math.round(pool.estimatedPoolUtilizationPercent || 0)
                            );
                            let barVariant = 'success';
                            if (pool.status === 'exceeded' || util >= 100) barVariant = 'danger';
                            else if (pool.status === 'warning' || util >= 75)
                              barVariant = 'warning';

                            return (
                              <Col md={6} lg={4} key={pool.platform}>
                                <Card
                                  style={{
                                    border: '1px solid #6c3fb5',
                                    borderRadius: '12px',
                                  }}
                                  className="h-100"
                                >
                                  <Card.Body className="p-3">
                                    <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                                      <div>
                                        <div
                                          style={{
                                            color: '#ffffff',
                                            fontWeight: 600,
                                            fontSize: '1rem',
                                          }}
                                        >
                                          {pool.platformDisplayName}
                                        </div>
                                        <div style={{ color: '#b8a3d9', fontSize: '0.78rem' }}>
                                          {pool.activeProjectsCount} active resource(s) •{' '}
                                          {pool.deploysThisMonth} deploy(s) this mo
                                        </div>
                                      </div>
                                      <div className="text-end" style={{ whiteSpace: 'nowrap' }}>
                                        <div
                                          style={{
                                            color:
                                              (pool.estimatedMonthlyUsdMax || 0) < 0.05
                                                ? '#4ade80'
                                                : '#fbbf24',
                                            fontWeight: 700,
                                            fontSize: '0.95rem',
                                          }}
                                        >
                                          {formatCostRange(
                                            pool.estimatedMonthlyUsdMin,
                                            pool.estimatedMonthlyUsdMax
                                          )}
                                        </div>
                                        {pool.officialPricingUrl && (
                                          <a
                                            href={pool.officialPricingUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            style={{ color: '#b89dff', fontSize: '0.74rem' }}
                                          >
                                            Pricing <FaExternalLinkAlt size={10} />
                                          </a>
                                        )}
                                      </div>
                                    </div>

                                    <ProgressBar
                                      now={Math.max(4, util)}
                                      variant={barVariant}
                                      style={{
                                        height: '7px',
                                        backgroundColor: 'rgba(255,255,255,0.1)',
                                      }}
                                      className="mb-2"
                                    />
                                    <div style={{ color: '#e0d6ff', fontSize: '0.78rem' }}>
                                      {toInrText(pool.poolSummary)}
                                    </div>
                                  </Card.Body>
                                </Card>
                              </Col>
                            );
                          })}
                        </Row>
                      </div>
                    )}

                    {/* Per-Project & Per-Database Table */}
                    <Card
                      style={{
                        border: '1px solid #6c3fb5',
                        borderRadius: '12px',
                        overflow: 'hidden',
                      }}
                    >
                      <Card.Body className="p-0">
                        <div
                          className="px-4 py-3 d-flex flex-wrap justify-content-between align-items-center gap-2"
                          style={{
                            backgroundColor: 'rgba(108, 63, 181, 0.2)',
                            borderBottom: '1px solid rgba(184, 157, 255, 0.2)',
                          }}
                        >
                          <h5 className="mb-0" style={{ color: '#ffffff', fontWeight: 600 }}>
                            Deployed Projects & Databases Breakdown
                          </h5>
                          <span style={{ color: '#b8a3d9', fontSize: '0.8rem' }}>
                            Click any project row to inspect or customize its traffic profile
                          </span>
                        </div>

                        {!overview.items || overview.items.length === 0 ? (
                          <div className="p-5 text-center" style={{ color: '#b8a3d9' }}>
                            No deployed projects or databases tracked yet. Try the{' '}
                            <Button
                              variant="link"
                              className="p-0 align-baseline"
                              style={{ color: '#b89dff' }}
                              onClick={() => setActiveTab('simulator')}
                            >
                              What-If Cost Simulator
                            </Button>{' '}
                            to compare platform pricing before deploying!
                          </div>
                        ) : (
                          <div className="table-responsive">
                            <Table
                              hover
                              variant="dark"
                              className="sd-cost-table align-middle"
                              style={{ fontSize: '0.85rem' }}
                            >
                              <thead>
                                <tr>
                                  <th style={{ width: '23%', minWidth: '190px' }}>Resource</th>
                                  <th style={{ width: '17%', minWidth: '155px' }}>
                                    Platform & Service
                                  </th>
                                  <th
                                    className="text-center"
                                    style={{ width: '10%', minWidth: '95px' }}
                                  >
                                    Deploys (Mo)
                                  </th>
                                  <th style={{ width: '18%', minWidth: '160px' }}>
                                    Free-Tier Usage
                                  </th>
                                  <th style={{ width: '16%', minWidth: '165px' }}>
                                    Est. Monthly Cost (INR)
                                  </th>
                                  <th style={{ width: '16%', minWidth: '200px' }}>
                                    Overage Safety
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {overview.items.map((item) => {
                                  const util = Math.min(
                                    100,
                                    Math.round(item.freeTierUtilizationPercent || 0)
                                  );
                                  const isSafe =
                                    (item.overageProtection || '')
                                      .toLowerCase()
                                      .includes('safe') ||
                                    (item.overageProtection || '')
                                      .toLowerCase()
                                      .includes('$0');

                                  return (
                                    <tr
                                      key={`${item.kind}-${item.id}`}
                                      onClick={() =>
                                        navigate(
                                          item.kind === 'database'
                                            ? '/database-deployments'
                                            : `/project/${item.id}`
                                        )
                                      }
                                      style={{ cursor: 'pointer' }}
                                    >
                                      <td>
                                        <div className="d-flex align-items-center gap-2">
                                          {item.kind === 'database' ? (
                                            <FaDatabase
                                              style={{ color: '#60a5fa', flexShrink: 0 }}
                                            />
                                          ) : (
                                            <FaRocket
                                              style={{ color: '#b89dff', flexShrink: 0 }}
                                            />
                                          )}
                                          <div style={{ minWidth: 0 }}>
                                            <div
                                              className="fw-semibold text-truncate"
                                              style={{ color: '#ffffff', maxWidth: '220px' }}
                                              title={item.name}
                                            >
                                              {item.name}
                                            </div>
                                            <div
                                              className="text-truncate"
                                              style={{
                                                color: '#9ca3af',
                                                fontSize: '0.75rem',
                                                maxWidth: '220px',
                                              }}
                                              title={item.repoId || ''}
                                            >
                                              {item.repoId ||
                                                (item.kind === 'database'
                                                  ? 'Managed SQL'
                                                  : 'Direct Upload')}
                                            </div>
                                          </div>
                                        </div>
                                      </td>

                                      <td>
                                        <div className="fw-semibold" style={{ color: '#ffffff' }}>
                                          {item.platformDisplayName}
                                        </div>
                                        <div style={{ color: '#b8a3d9', fontSize: '0.75rem' }}>
                                          {item.subServiceName}
                                        </div>
                                      </td>

                                      <td className="text-center">
                                        <span
                                          style={{
                                            display: 'inline-block',
                                            minWidth: '28px',
                                            padding: '2px 8px',
                                            borderRadius: '999px',
                                            backgroundColor: 'rgba(184, 157, 255, 0.14)',
                                            color: '#e0d6ff',
                                            fontWeight: 600,
                                            fontSize: '0.8rem',
                                          }}
                                        >
                                          {item.deploysThisMonth}
                                        </span>
                                      </td>

                                      <td>
                                        <div className="d-flex justify-content-between mb-1">
                                          <span
                                            style={{ color: '#e0d6ff', fontSize: '0.76rem' }}
                                          >
                                            {item.fitsFreeTier
                                              ? `${util}% of Free tier`
                                              : 'Paid / Over limit'}
                                          </span>
                                        </div>
                                        <ProgressBar
                                          now={item.fitsFreeTier ? Math.max(4, util) : 100}
                                          variant={
                                            !item.fitsFreeTier || util >= 100
                                              ? 'danger'
                                              : util >= 75
                                              ? 'warning'
                                              : 'success'
                                          }
                                          style={{
                                            height: '6px',
                                            backgroundColor: 'rgba(255,255,255,0.1)',
                                          }}
                                        />
                                      </td>

                                      <td>
                                        <div
                                          className="fw-bold"
                                          style={{
                                            color:
                                              (item.estimatedMonthlyUsdMax || 0) < 0.05
                                                ? '#4ade80'
                                                : '#fbbf24',
                                            fontSize: '0.92rem',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          {formatCostRange(
                                            item.estimatedMonthlyUsdMin,
                                            item.estimatedMonthlyUsdMax
                                          )}
                                        </div>
                                        <div className="sd-plan-pill">
                                          {toInrText(item.recommendedPlan)}
                                        </div>
                                      </td>

                                      <td>
                                        <div
                                          className="d-flex align-items-start gap-2"
                                          style={{
                                            color: isSafe ? '#86efac' : '#fde68a',
                                            fontSize: '0.76rem',
                                            lineHeight: 1.35,
                                          }}
                                        >
                                          {isSafe ? (
                                            <FaShieldAlt
                                              style={{ flexShrink: 0, marginTop: '2px' }}
                                            />
                                          ) : (
                                            <FaExclamationTriangle
                                              style={{ flexShrink: 0, marginTop: '2px' }}
                                            />
                                          )}
                                          <span>{toInrText(item.overageProtection)}</span>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </Table>
                          </div>
                        )}
                      </Card.Body>
                    </Card>
                  </>
                )
              )}
            </div>
          )}

          {/* ================================================================
              TAB 2: WHAT-IF MULTI-PLATFORM COST SIMULATOR
             ================================================================ */}
          {activeTab === 'simulator' && (
            <div>
              <Card
                style={{
                  border: '1px solid #6c3fb5',
                  borderRadius: '12px',
                }}
                className="mb-3"
              >
                <Card.Body className="p-3">
                  <Row className="g-3 align-items-end">
                    <Col md={4}>
                      <Form.Label
                        style={{ color: '#b89dff', fontSize: '0.8rem', fontWeight: 600 }}
                      >
                        Application / Workload Type
                      </Form.Label>
                      <Form.Select
                        value={simWorkload}
                        onChange={(e) => setSimWorkload(e.target.value)}
                        style={{
                          backgroundColor: '#1a0033',
                          color: '#ffffff',
                          border: '1px solid #6c3fb5',
                          fontSize: '0.86rem',
                        }}
                      >
                        <option value="static">Static Website / SPA (React, Vue, HTML)</option>
                        <option value="ssr">Full-Stack / SSR & Serverless (Next.js, Nuxt)</option>
                        <option value="backend">
                          Backend API / Server Container (Python, PHP, Node)
                        </option>
                        <option value="database">
                          Managed SQL Database (PostgreSQL / MySQL)
                        </option>
                      </Form.Select>
                    </Col>

                    <Col md={3}>
                      <Form.Label
                        style={{ color: '#b89dff', fontSize: '0.8rem', fontWeight: 600 }}
                      >
                        Cloud Region (Affects GCP / AWS)
                      </Form.Label>
                      <Form.Select
                        value={simRegion}
                        onChange={(e) => setSimRegion(e.target.value)}
                        style={{
                          backgroundColor: '#1a0033',
                          color: '#ffffff',
                          border: '1px solid #6c3fb5',
                          fontSize: '0.86rem',
                        }}
                      >
                        <option value="us-central1">
                          US Central / US East (GCP Always-Free Eligible)
                        </option>
                        <option value="eu-west-1">Europe (eu-west-1)</option>
                        <option value="ap-south-1">Asia Pacific — Mumbai (ap-south-1)</option>
                      </Form.Select>
                    </Col>

                    <Col md={3}>
                      <Form.Label
                        style={{ color: '#b89dff', fontSize: '0.8rem', fontWeight: 600 }}
                      >
                        {simWorkload === 'database'
                          ? `SQL Dump Size (${simSizeMb} MB)`
                          : `Repo / Asset Size (${simSizeMb} MB)`}
                      </Form.Label>
                      <Form.Range
                        min={1}
                        max={1500}
                        step={5}
                        value={simSizeMb}
                        onChange={(e) => setSimSizeMb(Number(e.target.value))}
                      />
                    </Col>

                    <Col md={2}>
                      <Form.Check
                        type="switch"
                        id="sim-private-repo"
                        label="Private Repo"
                        checked={simPrivateRepo}
                        onChange={(e) => setSimPrivateRepo(e.target.checked)}
                        style={{ color: '#e0d6ff', fontSize: '0.84rem' }}
                      />
                    </Col>
                  </Row>
                </Card.Body>
              </Card>

              <TrafficAssumptionsBar
                assumptions={simAssumptions}
                onChange={setSimAssumptions}
              />

              <CostComparisonTable
                estimates={simEstimates}
                loading={loadingSim}
                selectedPlatform={simSelectedPlatform}
                onSelectPlatform={(plat) => setSimSelectedPlatform(plat)}
                title="Simulated Monthly Cost Across Integrated SwiftDeploy Platforms (Click 'Select' to Inspect Details)"
              />

              {activeSimEstimate && (
                <CostBreakdownCard
                  estimate={activeSimEstimate}
                  loading={loadingSim}
                  title={`Detailed Breakdown — ${
                    activeSimEstimate.platformDisplayName || activeSimEstimate.platform
                  }`}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CostDashboard;
