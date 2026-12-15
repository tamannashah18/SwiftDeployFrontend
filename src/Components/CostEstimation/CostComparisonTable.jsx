import React from 'react';
import { Table, Badge, Button, Spinner, ProgressBar } from 'react-bootstrap';
import {
  FaCheckCircle,
  FaExclamationTriangle,
  FaExternalLinkAlt,
  FaShieldAlt,
  FaBan,
} from 'react-icons/fa';
import { formatCostRange, formatInrAmount, toInrText } from '../../api/costEstimation';
import '../../css/CostEstimation.css';

const CostComparisonTable = ({
  estimates = [],
  loading = false,
  selectedPlatform = null,
  onSelectPlatform = null,
  title = 'Side-by-Side Platform Cost & Free-Tier Comparison',
}) => {
  if (loading) {
    return (
      <div
        className="sd-cost-scope p-4 text-center rounded mb-3"
        style={{
          backgroundColor: 'rgba(45, 27, 78, 0.7)',
          border: '1px solid rgba(184, 157, 255, 0.25)',
        }}
      >
        <Spinner animation="border" size="sm" style={{ color: '#b89dff' }} className="me-2" />
        <span style={{ color: '#e0d6ff', fontSize: '13px' }}>
          Comparing free tiers, quotas, and overage behavior across platforms...
        </span>
      </div>
    );
  }

  if (!estimates || estimates.length === 0) {
    return null;
  }

  return (
    <div
      className="sd-cost-scope rounded mb-3 overflow-hidden"
      style={{
        backgroundColor: '#241242',
        border: '1px solid #6c3fb5',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
        width: '100%',
      }}
    >
      <div
        className="px-3 py-2 d-flex flex-wrap align-items-center justify-content-between gap-2"
        style={{
          backgroundColor: 'rgba(108, 63, 181, 0.25)',
          borderBottom: '1px solid rgba(184, 157, 255, 0.2)',
        }}
      >
        <span style={{ color: '#ffffff', fontWeight: 600, fontSize: '13.5px' }}>{title}</span>
        <span style={{ color: '#b8a3d9', fontSize: '11.5px' }}>
          Sorted by lowest estimated monthly cost (INR ₹) • Values are approximate
        </span>
      </div>

      <div className="table-responsive">
        <Table hover variant="dark" className="sd-cost-table align-middle" style={{ fontSize: '12.5px' }}>
          <thead>
            <tr>
              <th style={{ minWidth: '180px' }}>Platform & Service</th>
              <th style={{ minWidth: '140px' }}>Est. Monthly Cost</th>
              <th style={{ minWidth: '165px' }}>Free-Tier Usage</th>
              <th style={{ minWidth: '155px' }}>Recommended Tier</th>
              <th style={{ minWidth: '210px' }}>Billing / Overage Safety</th>
              <th className="text-end" style={{ minWidth: '95px' }}>
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            {estimates.map((est) => {
              const isSelected =
                selectedPlatform &&
                selectedPlatform.toLowerCase() === (est.platform || '').toLowerCase();
              const isUnsupported = est.supportedForWorkload === false;
              const util = Math.min(100, Math.round(est.freeTierUtilizationPercent || 0));
              const isZeroCost =
                (est.estimatedMonthlyUsdMax || 0) < 0.05 && est.fitsFreeTier && !isUnsupported;

              let progressVariant = 'success';
              if (util >= 100 || !est.fitsFreeTier) progressVariant = 'danger';
              else if (util >= 75) progressVariant = 'warning';

              const isHardCapSafe =
                (est.overageProtection || '').toLowerCase().includes('safe') ||
                (est.overageProtection || '').toLowerCase().includes('hard cap') ||
                (est.overageProtection || '').toLowerCase().includes('$0');

              return (
                <tr
                  key={est.platform}
                  style={{
                    backgroundColor: isSelected
                      ? 'rgba(108, 63, 181, 0.28)'
                      : 'transparent',
                    opacity: isUnsupported ? 0.6 : 1,
                  }}
                >
                  <td>
                    <div className="fw-semibold" style={{ color: '#ffffff' }}>
                      {est.platformDisplayName || est.platform}
                      {isSelected && (
                        <Badge bg="info" className="ms-2" style={{ fontSize: '10px' }}>
                          Active
                        </Badge>
                      )}
                    </div>
                    <div style={{ color: '#b8a3d9', fontSize: '11px' }}>
                      {est.subServiceName}
                      {est.sleepsOnIdle && (
                        <span style={{ color: '#fbbf24' }}> • Sleeps on idle</span>
                      )}
                    </div>
                  </td>

                  <td style={{ whiteSpace: 'nowrap' }}>
                    {isUnsupported ? (
                      <Badge bg="secondary" className="d-inline-flex align-items-center gap-1">
                        <FaBan size={10} /> Unsupported
                      </Badge>
                    ) : (
                      <>
                        <div
                          className="fw-bold"
                          style={{
                            color: isZeroCost
                              ? '#4ade80'
                              : est.fitsFreeTier
                              ? '#86efac'
                              : '#fbbf24',
                            fontSize: '13.5px',
                          }}
                        >
                          {formatCostRange(est.estimatedMonthlyUsdMin, est.estimatedMonthlyUsdMax)}
                        </div>
                        {est.withoutFreeTierMonthlyUsd > (est.estimatedMonthlyUsdMax || 0) + 0.25 && (
                          <div style={{ color: '#9ca3af', fontSize: '10.5px' }}>
                            ~{formatInrAmount(est.withoutFreeTierMonthlyUsd)}/mo after 12-mo promo
                          </div>
                        )}
                      </>
                    )}
                  </td>

                  <td>
                    {isUnsupported ? (
                      <span style={{ color: '#9ca3af', fontSize: '11px' }}>
                        {est.unsupportedReason || 'Static-only host'}
                      </span>
                    ) : (
                      <div>
                        <div className="d-flex justify-content-between mb-1">
                          <span style={{ color: '#e0d6ff', fontSize: '11px' }}>
                            {est.fitsFreeTier ? `${util}% of Free limit` : 'Exceeds Free tier'}
                          </span>
                        </div>
                        <ProgressBar
                          now={est.fitsFreeTier ? Math.max(4, util) : 100}
                          variant={progressVariant}
                          style={{ height: '6px', backgroundColor: 'rgba(255,255,255,0.1)' }}
                        />
                        {est.primaryBottleneck && est.primaryBottleneck !== 'None' && (
                          <div
                            className="mt-1 text-truncate"
                            style={{ color: '#b8a3d9', fontSize: '10.5px', maxWidth: '195px' }}
                            title={est.primaryBottleneck}
                          >
                            Key factor: {est.primaryBottleneck}
                          </div>
                        )}
                      </div>
                    )}
                  </td>

                  <td>
                    <span className="sd-plan-pill">
                      {toInrText(est.recommendedPlan || 'Free')}
                    </span>
                    {!est.commercialUseAllowedOnFree && (
                      <div style={{ color: '#fca5a5', fontSize: '10.5px', marginTop: '3px' }}>
                        Non-commercial free tier
                      </div>
                    )}
                  </td>

                  <td>
                    <div className="d-flex align-items-start gap-2" style={{ lineHeight: 1.35 }}>
                      {isHardCapSafe ? (
                        <FaShieldAlt
                          size={12}
                          style={{ color: '#4ade80', flexShrink: 0, marginTop: '2px' }}
                        />
                      ) : (
                        <FaExclamationTriangle
                          size={12}
                          style={{ color: '#fbbf24', flexShrink: 0, marginTop: '2px' }}
                        />
                      )}
                      <span
                        style={{
                          color: isHardCapSafe ? '#bbf7d0' : '#fde68a',
                          fontSize: '11.5px',
                        }}
                      >
                        {toInrText(est.overageProtection)}
                      </span>
                    </div>
                  </td>

                  <td className="text-end" style={{ whiteSpace: 'nowrap' }}>
                    <div className="d-inline-flex align-items-center gap-2">
                      {est.officialPricingUrl && (
                        <a
                          href={est.officialPricingUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Official Pricing Docs"
                          style={{ color: '#b89dff' }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <FaExternalLinkAlt size={11} />
                        </a>
                      )}
                      {onSelectPlatform && !isUnsupported && (
                        <Button
                          size="sm"
                          variant={isSelected ? 'light' : 'outline-light'}
                          onClick={() => onSelectPlatform(est.platform)}
                          style={{
                            fontSize: '11px',
                            padding: '3px 10px',
                            borderColor: '#b89dff',
                            color: isSelected ? '#1a0033' : '#e0d6ff',
                          }}
                        >
                          {isSelected ? (
                            <>
                              <FaCheckCircle className="me-1" size={10} /> Selected
                            </>
                          ) : (
                            'Select'
                          )}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
    </div>
  );
};

export default CostComparisonTable;
