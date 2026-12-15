import React, { useState } from 'react';
import { Button, Form, Row, Col, Badge } from 'react-bootstrap';
import { FaSlidersH, FaInfoCircle } from 'react-icons/fa';
import { DEFAULT_USAGE_PRESETS } from '../../api/costEstimation';
import '../../css/CostEstimation.css';

const TrafficAssumptionsBar = ({
  assumptions,
  onChange,
  compact = false,
  showSaveButton = false,
  onSave = null,
  saving = false,
}) => {
  const [expanded, setExpanded] = useState(false);

  const estBandwidthGb = (
    ((assumptions?.monthlyVisitors || 0) * (assumptions?.avgPageSizeMb || 2)) /
    1024
  ).toFixed(1);

  const handlePresetClick = (preset) => {
    onChange({
      ...assumptions,
      ...preset,
      presetId: preset.id,
    });
  };

  const handleField = (field, value) => {
    onChange({
      ...assumptions,
      presetId: 'custom',
      [field]: value,
    });
  };

  return (
    <div
      className="sd-cost-scope"
      style={{
        backgroundColor: '#23113f',
        border: '1px solid #6c3fb5',
        borderRadius: '10px',
        padding: compact ? '10px 14px' : '14px 18px',
        marginBottom: '1rem',
      }}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <span style={{ color: '#e0d6ff', fontSize: '0.85rem', fontWeight: 600 }}>
            Expected Traffic Profile:
          </span>
          {DEFAULT_USAGE_PRESETS.map((preset) => {
            const active = (assumptions?.presetId || 'starter') === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handlePresetClick(preset)}
                style={{
                  backgroundColor: active ? '#6c3fb5' : '#1a0033',
                  color: '#ffffff',
                  border: active ? '1px solid #b89dff' : '1px solid #4c2a85',
                  borderRadius: '999px',
                  padding: '4px 12px',
                  fontSize: '0.78rem',
                  fontWeight: active ? 600 : 400,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                  width: 'auto',
                }}
                title={preset.description}
              >
                {preset.label}
              </button>
            );
          })}
          {assumptions?.presetId === 'custom' && (
            <Badge bg="info" style={{ fontSize: '0.72rem' }}>
              Custom
            </Badge>
          )}
        </div>

        <div className="d-flex align-items-center gap-2 flex-wrap">
          <span style={{ color: '#b8a3d9', fontSize: '0.78rem' }}>
            ~{estBandwidthGb} GB/mo • {assumptions?.monthlyDeploys || 0} deploys/mo
          </span>
          <Button
            variant="outline-light"
            size="sm"
            onClick={() => setExpanded((prev) => !prev)}
            style={{
              fontSize: '0.76rem',
              padding: '3px 10px',
              borderColor: '#6c3fb5',
              color: '#e0d6ff',
            }}
          >
            <FaSlidersH className="me-1" />
            {expanded ? 'Hide Assumptions' : 'Customize'}
          </Button>
          {showSaveButton && onSave && (
            <Button
              size="sm"
              disabled={saving}
              onClick={onSave}
              style={{
                backgroundColor: '#6c3fb5',
                borderColor: '#6c3fb5',
                fontSize: '0.76rem',
                padding: '3px 10px',
              }}
            >
              {saving ? 'Saving...' : 'Save'}
            </Button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-3" style={{ borderTop: '1px solid rgba(184, 157, 255, 0.2)' }}>
          <Row className="g-3">
            <Col xs={12} md={6} lg={3}>
              <Form.Label style={{ color: '#b89dff', fontSize: '0.78rem', marginBottom: '4px' }}>
                Monthly Page Views:{' '}
                <strong style={{ color: '#fff' }}>
                  {Number(assumptions?.monthlyVisitors || 0).toLocaleString('en-IN')}
                </strong>
              </Form.Label>
              <Form.Range
                min={500}
                max={500000}
                step={500}
                value={Math.min(500000, assumptions?.monthlyVisitors || 10000)}
                onChange={(e) => handleField('monthlyVisitors', Number(e.target.value))}
              />
            </Col>

            <Col xs={12} md={6} lg={3}>
              <Form.Label style={{ color: '#b89dff', fontSize: '0.78rem', marginBottom: '4px' }}>
                Avg Transfer / View:{' '}
                <strong style={{ color: '#fff' }}>
                  {Number(assumptions?.avgPageSizeMb || 2).toFixed(1)} MB
                </strong>
              </Form.Label>
              <Form.Range
                min={0.5}
                max={10}
                step={0.5}
                value={assumptions?.avgPageSizeMb || 2.0}
                onChange={(e) => handleField('avgPageSizeMb', Number(e.target.value))}
              />
            </Col>

            <Col xs={12} md={6} lg={3}>
              <Form.Label style={{ color: '#b89dff', fontSize: '0.78rem', marginBottom: '4px' }}>
                Deploys / Month:{' '}
                <strong style={{ color: '#fff' }}>{assumptions?.monthlyDeploys || 15}</strong>
              </Form.Label>
              <Form.Range
                min={1}
                max={200}
                step={1}
                value={assumptions?.monthlyDeploys || 15}
                onChange={(e) => handleField('monthlyDeploys', Number(e.target.value))}
              />
            </Col>

            <Col xs={12} md={6} lg={3}>
              <Form.Label style={{ color: '#b89dff', fontSize: '0.78rem', marginBottom: '4px' }}>
                API / Function Reqs:{' '}
                <strong style={{ color: '#fff' }}>
                  {Number(assumptions?.monthlyServerlessRequests || 0).toLocaleString('en-IN')}
                </strong>
              </Form.Label>
              <Form.Range
                min={0}
                max={2000000}
                step={10000}
                value={Math.min(2000000, assumptions?.monthlyServerlessRequests || 50000)}
                onChange={(e) => handleField('monthlyServerlessRequests', Number(e.target.value))}
              />
            </Col>
          </Row>

          <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mt-2">
            <div className="d-flex flex-wrap gap-4">
              <Form.Check
                type="switch"
                id="cloud-free-tier-toggle"
                label="AWS / Azure account is in 12-month Free Tier"
                checked={!!assumptions?.assumeNewCloudFreeTier}
                onChange={(e) => handleField('assumeNewCloudFreeTier', e.target.checked)}
                style={{ color: '#e0d6ff', fontSize: '0.8rem' }}
              />
              <Form.Check
                type="switch"
                id="commercial-use-toggle"
                label="Commercial / Monetized Project (affects Vercel Hobby)"
                checked={!!assumptions?.isCommercialUse}
                onChange={(e) => handleField('isCommercialUse', e.target.checked)}
                style={{ color: '#e0d6ff', fontSize: '0.8rem' }}
              />
            </div>

            <small style={{ color: '#b8a3d9', fontSize: '0.74rem' }}>
              <FaInfoCircle className="me-1" />
              All estimates shown in INR (₹) at ~₹85/$1 USD based on official provider tiers.
            </small>
          </div>
        </div>
      )}
    </div>
  );
};

export default TrafficAssumptionsBar;
