import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DockerEngineStatusCard from '../Components/docker/DockerEngineStatusCard';
import { getDockerHealth, getDockerSystemInfo } from '../api/docker';

jest.mock('../api/docker', () => ({
  getDockerHealth: jest.fn(),
  getDockerSystemInfo: jest.fn(),
}));

describe('DockerEngineStatusCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders loading state and then Healthy engine metrics & system info', async () => {
    getDockerHealth.mockResolvedValueOnce({
      isAvailable: true,
      isSimulation: false,
      status: 'Healthy',
      osType: 'linux',
      architecture: 'aarch64',
      serverVersion: '29.8.0',
      apiVersion: '1.56',
      runningContainers: 2,
      totalContainers: 5,
      stoppedContainers: 3,
      totalImages: 8,
      endpoint: 'tcp://127.0.0.1:23750',
      endpointSource: 'Configuration (Docker:DaemonUri)',
      checkedAt: '2026-12-14T06:00:00Z',
    });
    getDockerSystemInfo.mockResolvedValueOnce({
      isAvailable: true,
      operatingSystem: 'Docker Desktop',
      kernelVersion: '6.10.14-linuxkit',
      cpuCount: 8,
      totalMemoryBytes: 8589934592,
      driver: 'overlay2',
      dockerRootDir: '/var/lib/docker',
    });

    render(<DockerEngineStatusCard autoLoad />);

    expect(screen.getByText(/Checking\.\.\./i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Healthy');
    });

    expect(screen.getByText('linux / aarch64')).toBeInTheDocument();
    expect(screen.getByText(/Server 29\.8\.0 \(API 1\.56\)/)).toBeInTheDocument();
    expect(screen.getByTestId('docker-container-counts')).toHaveTextContent('2 / 5');
    expect(screen.getByTestId('docker-image-count')).toHaveTextContent('8');
    expect(screen.getByText('Docker Desktop')).toBeInTheDocument();
    expect(screen.getByText('8.0 GB')).toBeInTheDocument();
    expect(screen.getByText('overlay2')).toBeInTheDocument();
  });

  test('renders Simulation state with explicit banner', () => {
    render(
      <DockerEngineStatusCard
        health={{
          isAvailable: true,
          isSimulation: true,
          status: 'Simulation',
          osType: 'linux',
          architecture: 'amd64',
          serverVersion: 'sim-1.0',
          runningContainers: 0,
          totalContainers: 0,
          totalImages: 0,
          message: 'Explicit simulation mode active.',
        }}
      />
    );

    expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Simulation');
    expect(screen.getByRole('status')).toHaveTextContent(/Simulation Mode Active/i);
  });

  test('renders Offline state with errorCode and handles error recovery via manual refresh', async () => {
    getDockerHealth
      .mockRejectedValueOnce(new Error('Connection refused to daemon'))
      .mockResolvedValueOnce({
        isAvailable: true,
        isSimulation: false,
        status: 'Healthy',
        osType: 'linux',
        architecture: 'aarch64',
        serverVersion: '29.8.0',
        runningContainers: 1,
        totalContainers: 4,
        totalImages: 6,
      });
    getDockerSystemInfo
      .mockRejectedValueOnce(new Error('Connection refused'))
      .mockResolvedValueOnce({
        operatingSystem: 'Docker Desktop',
        cpuCount: 4,
        totalMemoryBytes: 4294967296,
      });

    render(<DockerEngineStatusCard autoLoad />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Connection refused to daemon/i);
    });
    expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Offline');

    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));

    await waitFor(() => {
      expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Healthy');
    });
    expect(getDockerHealth).toHaveBeenCalledTimes(2);
    expect(getDockerSystemInfo).toHaveBeenCalledTimes(2);
  });

  test('displays backend offline diagnostic payload cleanly', () => {
    render(
      <DockerEngineStatusCard
        health={{
          isAvailable: false,
          isSimulation: false,
          status: 'Unreachable',
          errorCode: 'DOCKER_DAEMON_UNREACHABLE',
          message: 'SSH tunnel is not responding.',
          runningContainers: null,
          totalContainers: null,
          totalImages: null,
        }}
      />
    );

    expect(screen.getByTestId('docker-engine-status-badge')).toHaveTextContent('Unreachable');
    expect(screen.getByRole('alert')).toHaveTextContent('DOCKER_DAEMON_UNREACHABLE');
    expect(screen.getByRole('alert')).toHaveTextContent('SSH tunnel is not responding.');
    expect(screen.getByTestId('docker-container-counts')).toHaveTextContent('—');
  });
});
