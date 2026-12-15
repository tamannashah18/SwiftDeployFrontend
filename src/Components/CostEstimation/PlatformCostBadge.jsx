import React from 'react';
import { formatCostRange, toInrText } from '../../api/costEstimation';

const PlatformCostBadge = ({ estimate, loading = false }) => {
  if (loading) {
    return (
      <div
        className="mt-2 pt-2"
        style={{
          borderTop: '1px solid rgba(184, 157, 255, 0.18)',
          fontSize: '0.78rem',
          color: '#b8a3d9',
        }}
      >
        Calculating free-tier & cost estimate...
      </div>
    );
  }

  if (!estimate) return null;

  if (estimate.supportedForWorkload === false) {
    return (
      <div
        className="mt-2 pt-2 d-flex justify-content-between align-items-center"
        style={{ borderTop: '1px solid rgba(184, 157, 255, 0.18)', fontSize: '0.78rem' }}
      >
        <span style={{ color: '#fca5a5' }}>Static-only host</span>
        <span
          style={{
            backgroundColor: 'rgba(239, 68, 68, 0.2)',
            color: '#fca5a5',
            padding: '2px 8px',
            borderRadius: '999px',
            fontSize: '0.72rem',
          }}
        >
          Incompatible with Backend
        </span>
      </div>
    );
  }

  const util = Number(estimate.freeTierUtilizationPercent || 0);
  const fitsFree = estimate.fitsFreeTier;
  const nearLimit = fitsFree && util >= 75;

  let pillBg = 'rgba(74, 222, 128, 0.16)';
  let pillColor = '#4ade80';
  let pillText = util > 0 ? `Fits Free Tier (${Math.round(util)}%)` : 'Free Tier Eligible';

  if (!fitsFree) {
    pillBg = 'rgba(251, 191, 36, 0.18)';
    pillColor = '#fbbf24';
    pillText = toInrText(estimate.recommendedPlan) || 'Paid / Overage';
  } else if (nearLimit) {
    pillBg = 'rgba(251, 191, 36, 0.18)';
    pillColor = '#fbbf24';
    pillText = `Near Free Limit (${Math.round(util)}%)`;
  }

  return (
    <div
      className="mt-2 pt-2"
      style={{ borderTop: '1px solid rgba(184, 157, 255, 0.18)' }}
    >
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-1">
        <span style={{ color: '#ffffff', fontWeight: 600, fontSize: '0.84rem' }}>
          Est. {formatCostRange(estimate.estimatedMonthlyUsdMin, estimate.estimatedMonthlyUsdMax)}
        </span>
        <span
          style={{
            backgroundColor: pillBg,
            color: pillColor,
            padding: '2px 9px',
            borderRadius: '999px',
            fontSize: '0.71rem',
            fontWeight: 600,
          }}
        >
          {pillText}
        </span>
      </div>
      {estimate.subServiceName && (
        <div style={{ color: '#b8a3d9', fontSize: '0.72rem', marginTop: '2px' }}>
          {estimate.subServiceName}
        </div>
      )}
    </div>
  );
};

export default PlatformCostBadge;
