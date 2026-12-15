import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DockerContainerDeployModal, {
  formatContainerDeployError,
} from '../Components/docker/DockerContainerDeployModal';
import * as dockerApi from '../api/docker';

jest.mock('../api/apiClient', () => ({
  __esModule: true,
  default: {
    defaults: { baseURL: 'http://localhost:5280/api' },
    get: jest.fn(),
    post: jest.fn(),
    delete: jest.fn(),
  },
}));

jest.mock('../api/docker', () => {
  const actual = jest.requireActual('../api/docker');
  return {
    ...actual,
    deployDockerContainer: jest.fn(),
  };
});

const verifiedBuild = {
  buildId: 'build-1',
  projectId: 'proj-1',
  owner: 'acme',
  repoName: 'web',
  status: 'Succeeded',
  isTerminal: true,
  isSimulated: false,
  isDeployable: true,
  dockerImageRecordId: 'img-1',
};

const verifiedImageSinglePort = {
  imageRecordId: 'img-1',
  buildId: 'build-1',
  dockerImageId: 'sha256:abc',
  imageTag: 'swiftdeploy/acme-web:build-1',
  displayTag: 'v1.0.0',
  os: 'linux',
  architecture: 'arm64',
  exposedPorts: [8080],
  isSimulated: false,
  isDeployable: true,
};

describe('DockerContainerDeployModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    dockerApi.deployDockerContainer.mockResolvedValue({
      containerId: 'ctr-1',
      status: 'Running',
    });
  });

  test('disables Deploy for simulated builds, unconfirmed isDeployable: null builds, and missing image verification', () => {
    const onClose = jest.fn();

    const { rerender } = render(
      <DockerContainerDeployModal
        build={{ ...verifiedBuild, isSimulated: true }}
        image={{ ...verifiedImageSinglePort, isSimulated: true }}
        onClose={onClose}
      />
    );
    expect(screen.getByTestId('deploy-ineligible-banner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Deploy Container/i })).toBeDisabled();

    rerender(
      <DockerContainerDeployModal
        build={{ ...verifiedBuild, isDeployable: null }}
        image={{ ...verifiedImageSinglePort, isDeployable: null }}
        onClose={onClose}
      />
    );
    expect(screen.getByRole('button', { name: /Deploy Container/i })).toBeDisabled();

    rerender(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={null}
        imageVerified={false}
        onClose={onClose}
      />
    );
    expect(screen.getByRole('button', { name: /Deploy Container/i })).toBeDisabled();
  });

  test('shows engine unavailable warning when engineAvailable is false', () => {
    render(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={verifiedImageSinglePort}
        engineAvailable={false}
      />
    );

    expect(screen.getByTestId('deploy-engine-offline-warning')).toHaveTextContent(/Docker Engine Unavailable/i);
  });

  test('auto-selects single exposed port and requires explicit valid port for zero or multiple exposed ports', async () => {
    const { rerender } = render(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={verifiedImageSinglePort}
      />
    );

    const portInput = screen.getByLabelText(/Container Port/i);
    expect(portInput).toHaveValue(8080);
    expect(screen.getByText(/Auto-selected from image EXPOSE port 8080/i)).toBeInTheDocument();

    // Multiple exposed ports -> left blank and requires selection/input
    rerender(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={{ ...verifiedImageSinglePort, exposedPorts: [3000, 8080] }}
      />
    );
    expect(screen.getByLabelText(/Container Port/i)).toHaveValue(null);

    await userEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));
    expect(await screen.findByTestId('deploy-modal-error')).toHaveTextContent(/ContainerPort is required/i);
    expect(dockerApi.deployDockerContainer).not.toHaveBeenCalled();

    // Select via exposed port chip
    await userEvent.click(screen.getByRole('button', { name: ':3000' }));
    expect(screen.getByLabelText(/Container Port/i)).toHaveValue(3000);
  });

  test('validates environment keys, blocked keys, null characters, limits, never stores secrets in storage, and clears on close or deploy', async () => {
    const onContainerDeployed = jest.fn();
    const onClose = jest.fn();

    render(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={verifiedImageSinglePort}
        onContainerDeployed={onContainerDeployed}
        onClose={onClose}
      />
    );

    await userEvent.click(screen.getByRole('button', { name: /Add Variable/i }));
    const keyInput = screen.getByLabelText('Environment Key 1');
    const valInput = screen.getByLabelText('Environment Value 1');

    // Blocked security env key
    await userEvent.type(keyInput, 'LD_PRELOAD');
    await userEvent.type(valInput, '/tmp/evil.so');
    await userEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));
    expect(await screen.findByTestId('deploy-modal-error')).toHaveTextContent(/blocked for container security/i);
    expect(dockerApi.deployDockerContainer).not.toHaveBeenCalled();

    // Null char rejection
    await userEvent.clear(keyInput);
    await userEvent.type(keyInput, 'API_SECRET');
    fireEvent.change(valInput, { target: { value: 'abc\u0000def' } });
    await userEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));
    expect(await screen.findByTestId('deploy-modal-error')).toHaveTextContent(/invalid null character/i);

    // Valid env + custom resource settings -> deploy succeeds
    fireEvent.change(valInput, { target: { value: 'super-secret-value' } });
    await userEvent.clear(screen.getByLabelText(/Memory \(MB\)/i));
    await userEvent.type(screen.getByLabelText(/Memory \(MB\)/i), '1024');
    await userEvent.clear(screen.getByLabelText(/CPU Cores/i));
    await userEvent.type(screen.getByLabelText(/CPU Cores/i), '1.5');
    await userEvent.clear(screen.getByLabelText(/PIDs Limit/i));
    await userEvent.type(screen.getByLabelText(/PIDs Limit/i), '256');
    await userEvent.selectOptions(screen.getByLabelText(/Restart Policy/i), 'on-failure');
    await userEvent.click(screen.getByLabelText(/Start container automatically/i)); // false

    await userEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));

    await waitFor(() => {
      expect(dockerApi.deployDockerContainer).toHaveBeenCalledWith({
        buildId: 'build-1',
        projectId: 'proj-1',
        containerPort: 8080,
        environment: { API_SECRET: 'super-secret-value' },
        memoryLimitMb: 1024,
        cpuLimit: 1.5,
        pidsLimit: 256,
        restartPolicy: 'on-failure',
        autoStart: false,
      });
    });

    await waitFor(() => {
      expect(onContainerDeployed).toHaveBeenCalledWith(expect.objectContaining({ containerId: 'ctr-1' }));
    });
    // Sensitive form rows cleared and never written to browser storage
    await waitFor(() => {
      expect(screen.queryByLabelText('Environment Key 1')).not.toBeInTheDocument();
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // Adding an env variable then closing also clears rows
    await userEvent.click(screen.getByRole('button', { name: /Add Variable/i }));
    await userEvent.type(screen.getByLabelText('Environment Key 1'), 'TEMP_KEY');
    await userEvent.type(screen.getByLabelText('Environment Value 1'), 'temp-val');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.queryByLabelText('Environment Key 1')).not.toBeInTheDocument();
    });
  });

  test('enforces runtime caps and communicates constrained limits', async () => {
    render(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={verifiedImageSinglePort}
        runtimeCaps={{
          defaultMemoryLimitMb: 512,
          maxMemoryLimitMb: 1024,
          defaultCpuLimit: 0.5,
          maxCpuLimit: 1.0,
          defaultPidsLimit: 128,
          maxPidsLimit: 256,
        }}
      />
    );

    const memInput = screen.getByLabelText(/Memory \(MB\)/i);
    await userEvent.clear(memInput);
    await userEvent.type(memInput, '2048');

    expect(screen.getByText(/Exceeds backend runtime cap \(1024 MB\)/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));
    expect(await screen.findByTestId('deploy-modal-error')).toHaveTextContent(/exceeds active backend runtime cap of 1024 MB/i);
    expect(dockerApi.deployDockerContainer).not.toHaveBeenCalled();
  });

  test('maps all required backend deployment security and runtime errors clearly', async () => {
    const cases = [
      { errorCode: 'IMAGE_NOT_DEPLOYABLE', message: 'Not deployable' },
      { errorCode: 'IMAGE_MISSING_ON_DAEMON', message: 'Missing tag' },
      { errorCode: 'SIMULATION_MODE_MISMATCH', message: 'Sim mismatch' },
      { errorCode: 'IMAGE_ENDPOINT_MISMATCH', message: 'Wrong engine' },
      { errorCode: 'ROOT_CONTAINER_USER_REJECTED', message: 'UID 0 rejected' },
      { errorCode: 'CONTAINER_PORT_REQUIRED', message: 'Port required' },
      { errorCode: 'INVALID_CONTAINER_PORT', message: 'Bad port' },
      { errorCode: 'QuotaExceeded', status: 429, message: 'Quota hit' },
      { errorCode: 'PortExhausted', status: 503, message: 'No ports' },
      { errorCode: 'DAEMON_OFFLINE', status: 503, message: 'Daemon down' },
      { errorCode: 'RUNTIME_NOT_READY', status: 503, runtimeState: 'Initializing', message: 'Not ready' },
      { errorCode: 'CleanupPending', status: 503, message: 'Cleanup pending' },
      { errorCode: 'START_PORT_CONFLICT', status: 409, message: 'Port busy' },
      { errorCode: 'DaemonError', status: 502, message: 'Daemon failed' },
    ];

    for (const errCase of cases) {
      const formatted = formatContainerDeployError(errCase);
      expect(formatted).toContain(`[${errCase.errorCode}]`);
      expect(formatted).toContain(errCase.message);
    }

    // Verify modal surfaces rejected backend error verbatim with code
    dockerApi.deployDockerContainer.mockRejectedValueOnce({
      status: 400,
      errorCode: 'ROOT_CONTAINER_USER_REJECTED',
      message: 'Deployable image runs as root; UID 0 is rejected.',
    });

    render(
      <DockerContainerDeployModal
        build={verifiedBuild}
        image={verifiedImageSinglePort}
      />
    );
    await userEvent.click(screen.getByRole('button', { name: /Deploy Container/i }));
    expect(await screen.findByTestId('deploy-modal-error')).toHaveTextContent(
      '[ROOT_CONTAINER_USER_REJECTED] Deployable image runs as root; UID 0 is rejected.'
    );
  });
});
