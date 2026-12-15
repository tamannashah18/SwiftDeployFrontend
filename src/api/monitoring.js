import apiClient from './apiClient';

export const getMonitoringOverview = async () => {
  try {
    const response = await apiClient.get('/monitoring/overview');
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const getMonitorDetails = async (monitorId, hours = 24) => {
  try {
    const response = await apiClient.get(`/monitoring/monitors/${monitorId}`, {
      params: { hours }
    });
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const getProjectMonitoring = async (projectId, hours = 24) => {
  try {
    const response = await apiClient.get(`/monitoring/project/${projectId}`, {
      params: { hours }
    });
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const createMonitor = async (payload) => {
  try {
    const response = await apiClient.post('/monitoring/monitors', payload);
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const updateMonitor = async (monitorId, payload) => {
  try {
    const response = await apiClient.put(`/monitoring/monitors/${monitorId}`, payload);
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const triggerMonitorCheck = async (monitorId) => {
  try {
    const response = await apiClient.post(`/monitoring/monitors/${monitorId}/check`);
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const syncMonitoredApps = async () => {
  try {
    const response = await apiClient.post('/monitoring/sync');
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

export const deleteMonitor = async (monitorId) => {
  try {
    const response = await apiClient.delete(`/monitoring/monitors/${monitorId}`);
    return response.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};
