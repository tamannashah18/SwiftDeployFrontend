import apiClient from './apiClient';

// Approximate USD -> INR conversion rate for Indian Rupee display
export const USD_TO_INR_RATE = 85;

export const DEFAULT_USAGE_PRESETS = [
  {
    id: 'prototype',
    label: 'Prototype (1k)',
    description: 'Portfolio, coursework, or early demo (~1.5 GB/mo)',
    monthlyVisitors: 1000,
    avgPageSizeMb: 1.5,
    monthlyDeploys: 8,
    monthlyServerlessRequests: 5000,
    avgExecutionMs: 120,
    expectedStorageGb: 0.25,
    assumeNewCloudFreeTier: true,
    isCommercialUse: false,
  },
  {
    id: 'starter',
    label: 'Starter (10k)',
    description: 'Personal project or small community site (~20 GB/mo)',
    monthlyVisitors: 10000,
    avgPageSizeMb: 2.0,
    monthlyDeploys: 15,
    monthlyServerlessRequests: 50000,
    avgExecutionMs: 150,
    expectedStorageGb: 0.5,
    assumeNewCloudFreeTier: true,
    isCommercialUse: false,
  },
  {
    id: 'growing',
    label: 'Growing (100k)',
    description: 'Startup or active production site (~200 GB/mo)',
    monthlyVisitors: 100000,
    avgPageSizeMb: 2.0,
    monthlyDeploys: 40,
    monthlyServerlessRequests: 500000,
    avgExecutionMs: 180,
    expectedStorageGb: 2.0,
    assumeNewCloudFreeTier: false,
    isCommercialUse: true,
  },
  {
    id: 'high',
    label: 'High Traffic (500k)',
    description: 'High-volume production app (~1.2 TB/mo)',
    monthlyVisitors: 500000,
    avgPageSizeMb: 2.5,
    monthlyDeploys: 100,
    monthlyServerlessRequests: 3000000,
    avgExecutionMs: 200,
    expectedStorageGb: 10.0,
    assumeNewCloudFreeTier: false,
    isCommercialUse: true,
  },
];

export const getDefaultStarterAssumptions = () => ({
  ...DEFAULT_USAGE_PRESETS[1],
  presetId: 'starter',
});

export const formatInrAmount = (usdValue) => {
  const usd = Number(usdValue || 0);
  if (usd < 0.005) return '₹0';
  const inr = usd * USD_TO_INR_RATE;
  if (inr >= 10) {
    return `₹${Math.round(inr).toLocaleString('en-IN')}`;
  }
  if (inr >= 0.1) {
    return `₹${inr.toFixed(2)}`;
  }
  return `₹${inr.toFixed(3)}`;
};

export const formatCostRange = (minUsd, maxUsd) => {
  const min = Number(minUsd || 0);
  const max = Number(maxUsd || 0);
  if (min < 0.01 && max < 0.05) return '₹0 / mo';
  if (Math.abs(max - min) < 0.05) return `~${formatInrAmount(min)} / mo`;
  return `~${formatInrAmount(min)} – ${formatInrAmount(max)} / mo`;
};

/**
 * Converts embedded USD dollar amounts (e.g. "$9/mo", "$0", "$0.15/GB") in
 * provider plan labels, notes, and warnings into Indian Rupees (₹), while
 * preserving non-numeric identifiers such as Azure "$web".
 */
export const toInrText = (text) => {
  if (!text || typeof text !== 'string') return text || '';
  return text.replace(/\$(\d+(?:,\d{3})*(?:\.\d+)?)/g, (_, rawNum) => {
    const usd = parseFloat(rawNum.replace(/,/g, ''));
    if (Number.isNaN(usd) || usd === 0) return '₹0';
    const inr = usd * USD_TO_INR_RATE;
    if (inr >= 10) return `₹${Math.round(inr).toLocaleString('en-IN')}`;
    if (inr >= 1) return `₹${inr.toFixed(2)}`;
    if (inr >= 0.01) return `₹${inr.toFixed(2)}`;
    return `₹${inr.toFixed(4)}`;
  });
};

export const getCostPresets = async () => {
  const response = await apiClient.get('/cost-estimation/presets');
  return response.data;
};

export const estimatePlatformCost = async (payload) => {
  const response = await apiClient.post('/cost-estimation/estimate', payload);
  return response.data;
};

export const comparePlatformsCost = async (payload) => {
  const response = await apiClient.post('/cost-estimation/compare', payload);
  return Array.isArray(response.data) ? response.data : response.data?.estimates || [];
};

export const getProjectCostAndUsage = async (projectId, assumptions = null) => {
  const params = {};
  if (assumptions) {
    params.monthlyVisitors = assumptions.monthlyVisitors;
    params.avgPageSizeMb = assumptions.avgPageSizeMb;
    params.monthlyDeploys = assumptions.monthlyDeploys;
    params.monthlyServerlessRequests = assumptions.monthlyServerlessRequests;
    params.assumeNewCloudFreeTier = assumptions.assumeNewCloudFreeTier;
    params.isCommercialUse = assumptions.isCommercialUse;
  }
  const response = await apiClient.get(`/cost-estimation/project/${projectId}`, { params });
  return response.data;
};

export const saveProjectAssumptions = async (projectId, assumptions) => {
  const response = await apiClient.put(
    `/cost-estimation/project/${projectId}/assumptions`,
    assumptions
  );
  return response.data;
};

export const getAccountCostOverview = async (assumptions = null) => {
  const response = await apiClient.post(
    '/cost-estimation/account-overview',
    assumptions || getDefaultStarterAssumptions()
  );
  return response.data;
};
