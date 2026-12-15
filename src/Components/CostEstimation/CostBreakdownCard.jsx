import React, { useState } from 'react';
import { Card, Badge, Table, Alert, Button } from 'react-bootstrap';
import {
  FaExternalLinkAlt,
  FaExclamationTriangle,
  FaChevronDown,
  FaChevronUp,
  FaShieldAlt,
} from 'react-icons/fa';
import { formatCostRange, toInrText } from '../../api/costEstimation';
import '../../css/CostEstimation.css';

const CostBreakdownCard = ({
  estimate,
  loading = false,
  title = 'Estimated Monthly Hosting Cost & Free-Tier Analysis',
}) => {
  const [showAssumptions, setShowAssumptions] = useState(false);

  if (loading) {
    return (
      <div className="sd-cost-scope mb-3">
        <Card
          style={{
            backgroundColor: '#2d1b4e',
            border: '1px solid #6c3fb5',
            borderRadius: '12px',
          }}
        >
          <Card.Body className="text-center py-4" style={{ color: '#e0d6ff' }}>
            Calculating cost & free-tier quota breakdown...
          </Card.Body>
        </Card>
      </div>
    );
  }

  if (!estimate) return null;

  const isSafeCap = (estimate.overageProtection || '').toLowerCase().includes('safe');

  return (
    <div className="sd-cost-scope mb-3">
      <Card
        style={{
          backgroundColor: '#2d1b4e',
          border: '1px solid #6c3fb5',
          borderRadius: '12px',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
        }}
      >
        <Card.Body className="p-4">
          {/* Header Row */}
          <div className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-3">
            <div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <h5 className="mb-0" style={{ color: '#ffffff', fontWeight: 600 }}>
                  {title}
                </h5>
                <Badge
                  bg={estimate.fitsFreeTier ? 'success' : 'warning'}
                  text={estimate.fitsFreeTier ? 'light' : 'dark'}
                >
                  {estimate.fitsFreeTier ? 'Fits Free Tier' : 'May Incur Charges / Upgrade'}
                </Badge>
              </div>
              <div style={{ color: '#b8a3d9', fontSize: '0.83rem', marginTop: '4px' }}>
                <strong>{estimate.platformDisplayName}</strong> • {estimate.subServiceName} • Workload:{' '}
                {estimate.workloadClassification}
              </div>
            </div>

            <div className="text-md-end">
              <div
                style={{
                  fontSize: '1.45rem',
                  fontWeight: 700,
                  color: estimate.fitsFreeTier ? '#4ade80' : '#fbbf24',
                }}
              >
                {formatCostRange(estimate.estimatedMonthlyUsdMin, estimate.estimatedMonthlyUsdMax)}
              </div>
              <div style={{ fontSize: '0.76rem', color: '#b8a3d9' }}>
                Approximate • Recommended:{' '}
                <strong style={{ color: '#e0d6ff' }}>
                  {toInrText(estimate.recommendedPlan)}
                </strong>
              </div>
            </div>
          </div>

          {/* Billing Protection Banner */}
          <div
            className="d-flex align-items-center gap-2 p-2 px-3 mb-3"
            style={{
              backgroundColor: '#1a0033',
              borderRadius: '8px',
              border: `1px solid ${
                isSafeCap ? 'rgba(74, 222, 128, 0.35)' : 'rgba(251, 191, 36, 0.4)'
              }`,
              fontSize: '0.8rem',
              color: isSafeCap ? '#86efac' : '#fde68a',
            }}
          >
            <FaShieldAlt style={{ flexShrink: 0 }} />
            <span>
              <strong>{toInrText(estimate.billingModel)}:</strong>{' '}
              {toInrText(estimate.overageProtection)}
            </span>
          </div>

          {/* Warnings */}
          {Array.isArray(estimate.warnings) &&
            estimate.warnings.map((w, idx) => (
              <Alert
                key={idx}
                variant={
                  w.severity === 'critical'
                    ? 'danger'
                    : w.severity === 'warning'
                    ? 'warning'
                    : 'info'
                }
                className="py-2 px-3 mb-2"
                style={{ fontSize: '0.82rem' }}
              >
                <FaExclamationTriangle className="me-2" />
                <strong>{toInrText(w.title)}:</strong> {toInrText(w.message)}
              </Alert>
            ))}

          {/* Free-Tier Quota Meters */}
          {Array.isArray(estimate.quotaMeters) && estimate.quotaMeters.length > 0 && (
            <div className="mt-3 mb-3">
              <div
                style={{
                  color: '#b89dff',
                  fontSize: '0.78rem',
                  textTransform: 'uppercase',
                  fontWeight: 600,
                  letterSpacing: '0.5px',
                  marginBottom: '8px',
                }}
              >
                Free-Tier Quota Utilization
              </div>
              <div className="row g-3">
                {estimate.quotaMeters.map((m, idx) => {
                  const pct = Number(m.utilizationPercent || 0);
                  const barColor = m.isUnlimited
                    ? '#4ade80'
                    : pct > 100
                    ? '#f87171'
                    : pct >= 80
                    ? '#fbbf24'
                    : '#4ade80';

                  return (
                    <div key={idx} className="col-12 col-md-6">
                      <div
                        style={{
                          backgroundColor: '#1a0033',
                          border: '1px solid rgba(108, 63, 181, 0.6)',
                          borderRadius: '8px',
                          padding: '10px 12px',
                        }}
                      >
                        <div className="d-flex justify-content-between align-items-center mb-1">
                          <span style={{ color: '#ffffff', fontSize: '0.82rem', fontWeight: 500 }}>
                            {m.metric}
                          </span>
                          <span style={{ color: barColor, fontSize: '0.78rem', fontWeight: 600 }}>
                            {m.isUnlimited ? 'Unlimited (₹0)' : `${pct}% used`}
                          </span>
                        </div>
                        <div
                          style={{
                            height: '7px',
                            backgroundColor: '#2d1b4e',
                            borderRadius: '4px',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: m.isUnlimited ? '12%' : `${Math.min(100, pct)}%`,
                              height: '100%',
                              backgroundColor: barColor,
                              transition: 'width 0.25s ease',
                            }}
                          />
                        </div>
                        <div style={{ color: '#b8a3d9', fontSize: '0.73rem', marginTop: '5px' }}>
                          {toInrText(m.detail)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Line Items Breakdown */}
          {Array.isArray(estimate.lineItems) && estimate.lineItems.length > 0 && (
            <div className="mt-3">
              <div
                style={{
                  color: '#b89dff',
                  fontSize: '0.78rem',
                  textTransform: 'uppercase',
                  fontWeight: 600,
                  letterSpacing: '0.5px',
                  marginBottom: '6px',
                }}
              >
                Estimated Cost Breakdown (INR)
              </div>
              <div className="table-responsive">
                <Table
                  variant="dark"
                  size="sm"
                  className="sd-cost-table mb-2"
                  style={{ fontSize: '0.8rem' }}
                >
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Projected Usage</th>
                      <th>Included Free Allowance</th>
                      <th>Est. Cost (INR)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {estimate.lineItems.map((item, idx) => (
                      <tr key={idx}>
                        <td>
                          <div style={{ color: '#ffffff', fontWeight: 500 }}>{item.label}</div>
                          {item.note && (
                            <div style={{ color: '#b8a3d9', fontSize: '0.72rem' }}>
                              {toInrText(item.note)}
                            </div>
                          )}
                        </td>
                        <td style={{ color: '#e0d6ff' }}>{item.estimatedUsage}</td>
                        <td style={{ color: '#86efac' }}>{item.freeAllowance}</td>
                        <td
                          style={{
                            fontWeight: 600,
                            color: item.maxMonthlyUsd > 0 ? '#fbbf24' : '#4ade80',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {formatCostRange(item.minMonthlyUsd, item.maxMonthlyUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </div>
          )}

          {/* Expandable Assumptions & Official Source Footer */}
          <div
            className="d-flex flex-wrap justify-content-between align-items-center mt-2 pt-2"
            style={{ borderTop: '1px solid rgba(184, 157, 255, 0.2)' }}
          >
            <Button
              variant="link"
              size="sm"
              onClick={() => setShowAssumptions((prev) => !prev)}
              style={{ color: '#b89dff', textDecoration: 'none', fontSize: '0.78rem' }}
            >
              {showAssumptions ? (
                <FaChevronUp className="me-1" />
              ) : (
                <FaChevronDown className="me-1" />
              )}
              Assumptions & Methodology
            </Button>

            <div
              className="d-flex align-items-center gap-3"
              style={{ fontSize: '0.75rem', color: '#b8a3d9' }}
            >
              <span>Catalog verified: {estimate.catalogVerifiedAt || 'Nov 2026'}</span>
              {estimate.officialPricingUrl && (
                <a
                  href={estimate.officialPricingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: '#b89dff', textDecoration: 'none' }}
                >
                  Official Pricing Docs <FaExternalLinkAlt size={10} className="ms-1" />
                </a>
              )}
            </div>
          </div>

          {showAssumptions && (
            <div
              className="mt-2 p-3"
              style={{
                backgroundColor: '#1a0033',
                borderRadius: '8px',
                fontSize: '0.77rem',
                color: '#e0d6ff',
              }}
            >
              <ul className="mb-1 ps-3">
                {(estimate.assumptionsSummary || []).map((line, i) => (
                  <li key={i}>{toInrText(line)}</li>
                ))}
                <li>
                  Provider USD rates are converted to Indian Rupees at ~₹85 per $1 USD (excluding applicable taxes/FX fees).
                </li>
                <li>
                  Free-tier allowances are shared across all projects in your hosting provider account; external projects outside SwiftDeploy also draw from those quotas.
                </li>
                <li>
                  Estimates are approximate planning projections, not binding provider invoices.
                </li>
              </ul>
            </div>
          )}
        </Card.Body>
      </Card>
    </div>
  );
};

export default CostBreakdownCard;
