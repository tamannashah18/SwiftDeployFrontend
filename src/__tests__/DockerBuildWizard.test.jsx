import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DockerBuildWizard from '../Components/docker/DockerBuildWizard';
import * as dockerApi from '../api/docker';
import * as projectsApi from '../api/projects';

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
    generateDockerConfig: jest.fn(),
    validateDockerConfig: jest.fn(),
    enqueueDockerBuild: jest.fn(),
  };
});

jest.mock('../api/projects', () => ({
  getUserProjects: jest.fn(),
  getGitHubRepositories: jest.fn(),
}));

const sampleGeneratedConfig = {
  success: true,
  owner: 'octocat',
  repoName: 'hello-world',
  branch: 'main',
  detectedStack: {
    projectType: 'Frontend SPA',
    language: 'JavaScript',
    framework: 'React',
    packageManager: 'npm',
    technologies: ['React', 'nginx'],
  },
  dockerfile: 'FROM node:20-alpine\nUSER node\nCMD ["node", "server.js"]',
  dockerfilePath: 'Dockerfile',
  dockerfileExistsInRepo: false,
  dockerfileSource: 'DetectedTemplate',
  dockerignore: 'node_modules\n.git',
  dockerignoreExistsInRepo: true,
  dockerignoreSource: 'Repository',
  exposedPort: 3000,
  baseImages: ['node:20-alpine'],
  notes: ['Non-root user configured cleanly.'],
  usedAiFallback: false,
  validation: {
    isValid: true,
    canProceedWithConfirmation: true,
    requiresUserConfirmation: true,
    errorCount: 0,
    warningCount: 0,
    errors: [],
    warnings: [],
    summary: 'Passed with no blocking security errors.',
  },
};

describe('DockerBuildWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    projectsApi.getUserProjects.mockResolvedValue({ projects: [] });
    projectsApi.getGitHubRepositories.mockResolvedValue([]);
  });

  test('prefills project details and preserves projectId across generate and enqueue', async () => {
    const onBuildEnqueued = jest.fn();
    dockerApi.generateDockerConfig.mockResolvedValueOnce(sampleGeneratedConfig);
    dockerApi.enqueueDockerBuild.mockResolvedValueOnce({
      success: true,
      build: {
        buildId: 'build-101',
        projectId: 'proj-99',
        owner: 'octocat',
        repoName: 'hello-world',
        branch: 'release',
        status: 'Queued',
        isSimulated: false,
        isDeployable: null,
        isTerminal: false,
      },
    });

    const project = {
      id: 'proj-99',
      projectName: 'OctoApp',
      repoId: 'octocat/hello-world',
      branch: 'release',
    };

    render(<DockerBuildWizard project={project} onBuildEnqueued={onBuildEnqueued} />);

    expect(screen.getByTestId('wizard-project-badge')).toHaveTextContent('Project: OctoApp');
    expect(screen.queryByLabelText(/SwiftDeploy Project/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Repository Owner/i)).toHaveValue('octocat');
    expect(screen.getByLabelText(/Repository Name/i)).toHaveValue('hello-world');
    expect(screen.getByLabelText(/Branch/i)).toHaveValue('release');

    await userEvent.click(screen.getByRole('button', { name: /Generate Configuration/i }));

    await waitFor(() => {
      expect(dockerApi.generateDockerConfig).toHaveBeenCalledWith({
        projectId: 'proj-99',
        owner: 'octocat',
        repoName: 'hello-world',
        branch: 'release',
        dockerfilePath: 'Dockerfile',
        forceRegenerate: false,
      });
    });

    expect(await screen.findByText(/Detected Stack & Generation Source/i)).toBeInTheDocument();
    expect(screen.getByText('Frontend SPA')).toBeInTheDocument();
    expect(screen.getByText(/Repo file existed: No/i)).toBeInTheDocument();
    expect(screen.getByText(/Repo file existed: Yes/i)).toBeInTheDocument();

    const confirmCheckbox = screen.getByLabelText(/I have reviewed the Dockerfile and any warnings/i);
    const enqueueButton = screen.getByRole('button', { name: /Enqueue Build/i });
    expect(enqueueButton).toBeDisabled();

    await userEvent.type(screen.getByLabelText(/Display Tag/i), 'v1.0.0');
    await userEvent.click(screen.getByLabelText(/No Cache/i));
    await userEvent.click(screen.getByLabelText(/Pull Base Image/i));
    await userEvent.click(confirmCheckbox);
    expect(enqueueButton).toBeEnabled();

    await userEvent.click(enqueueButton);

    await waitFor(() => {
      expect(dockerApi.enqueueDockerBuild).toHaveBeenCalledWith({
        projectId: 'proj-99',
        owner: 'octocat',
        repoName: 'hello-world',
        branch: 'main',
        dockerfilePath: 'Dockerfile',
        dockerfileContent: sampleGeneratedConfig.dockerfile,
        dockerignoreContent: sampleGeneratedConfig.dockerignore,
        confirmWarnings: true,
        displayTag: 'v1.0.0',
        noCache: true,
        pull: true,
      });
    });

    expect(await screen.findByTestId('enqueued-build-summary')).toBeInTheDocument();
    expect(onBuildEnqueued).toHaveBeenCalledWith(expect.objectContaining({ buildId: 'build-101' }));
    expect(screen.getByText(/Not Yet Deployable:/i)).toBeInTheDocument();
  });

  test('loads projects and GitHub repos in standalone mode and blocks enqueue on validation errors until fixed', async () => {
    projectsApi.getUserProjects.mockResolvedValueOnce({
      projects: [{ id: 'proj-1', projectName: 'My Web', repoId: 'acme/web', branch: 'main' }],
    });
    projectsApi.getGitHubRepositories.mockResolvedValueOnce([
      { id: 1, name: 'api-service', full_name: 'acme/api-service', default_branch: 'develop', owner: { login: 'acme' } },
    ]);

    dockerApi.generateDockerConfig.mockResolvedValueOnce({
      ...sampleGeneratedConfig,
      owner: 'acme',
      repoName: 'api-service',
      branch: 'develop',
      usedAiFallback: true,
      validation: {
        isValid: false,
        canProceedWithConfirmation: false,
        requiresUserConfirmation: true,
        errorCount: 1,
        warningCount: 0,
        errors: [
          {
            ruleId: 'ROOT_USER',
            severity: 'Error',
            target: 'Dockerfile',
            lineNumber: 2,
            linePreview: 'USER root',
            message: 'Container must not run as root.',
            remediation: 'Add a non-root USER instruction.',
          },
        ],
        warnings: [],
        summary: 'Blocked by 1 security error.',
      },
    });

    dockerApi.validateDockerConfig.mockResolvedValueOnce({
      isValid: true,
      canProceedWithConfirmation: true,
      requiresUserConfirmation: true,
      errorCount: 0,
      warningCount: 1,
      errors: [],
      warnings: [
        {
          ruleId: 'LATEST_TAG',
          severity: 'Warning',
          target: 'Dockerfile',
          lineNumber: 1,
          linePreview: 'FROM node:latest',
          message: 'Avoid mutable :latest image tags.',
          remediation: 'Pin an immutable version or digest.',
        },
      ],
      summary: '1 warning requires confirmation.',
    });

    render(<DockerBuildWizard userId="user-1" />);

    const ghSelect = await screen.findByLabelText(/GitHub Repository/i);
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'acme/api-service' })).toBeInTheDocument();
    });

    await userEvent.selectOptions(ghSelect, 'acme/api-service');
    expect(screen.getByLabelText(/Repository Owner/i)).toHaveValue('acme');
    expect(screen.getByLabelText(/Repository Name/i)).toHaveValue('api-service');
    expect(screen.getByLabelText(/Branch/i)).toHaveValue('develop');

    await userEvent.click(screen.getByRole('button', { name: /Generate Configuration/i }));

    expect(await screen.findByText(/AI Fallback Used/i)).toBeInTheDocument();
    expect(screen.getByText(/Container must not run as root/i)).toBeInTheDocument();
    expect(screen.getByText(/Add a non-root USER instruction/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enqueue Build/i })).toBeDisabled();

    // Edit Dockerfile -> marks validation stale
    const editor = screen.getByLabelText(/Edit Dockerfile/i);
    await userEvent.clear(editor);
    await userEvent.type(editor, 'FROM node:latest\nUSER appuser');

    expect(screen.getByTestId('validation-stale-banner')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Enqueue Build/i })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: /Validate Configuration/i }));

    expect(await screen.findByText(/Avoid mutable :latest image tags/i)).toBeInTheDocument();
    const confirmCheckbox = screen.getByLabelText(/I have reviewed the Dockerfile and any warnings/i);
    await userEvent.click(confirmCheckbox);
    expect(screen.getByRole('button', { name: /Enqueue Build/i })).toBeEnabled();
  });

  test('displays friendly messages for 429 queue limit and 503 queue full errors', async () => {
    dockerApi.generateDockerConfig.mockResolvedValueOnce(sampleGeneratedConfig);
    dockerApi.enqueueDockerBuild
      .mockRejectedValueOnce({
        status: 429,
        errorCode: 'TOO_MANY_QUEUED_BUILDS',
        message: 'Per-user queued build limit reached (429).',
      })
      .mockRejectedValueOnce({
        status: 503,
        errorCode: 'BUILD_QUEUE_FULL',
        message: 'Global Docker build queue is full (503).',
      });

    render(<DockerBuildWizard project={{ id: 'proj-1', repoId: 'octocat/hello-world', branch: 'main' }} />);
    await userEvent.click(screen.getByRole('button', { name: /Generate Configuration/i }));

    await userEvent.click(await screen.findByLabelText(/I have reviewed the Dockerfile and any warnings/i));
    const enqueueBtn = screen.getByRole('button', { name: /Enqueue Build/i });

    await userEvent.click(enqueueBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(/429/);

    await userEvent.click(enqueueBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(/503/);
  });
});
