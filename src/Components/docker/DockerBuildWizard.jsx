import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, Col, Form, Row, Spinner } from 'react-bootstrap';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  FileCode2,
  GitBranch,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import ConfigViewer from '../ConfigViewer';
import {
  enqueueDockerBuild,
  generateDockerConfig,
  isDockerBuildDeployable,
  parseRepoFullName,
  validateDockerConfig,
} from '../../api/docker';
import { getGitHubRepositories, getUserProjects } from '../../api/projects';
import '../../css/Docker.css';

const SEGMENT_REGEX = /^[a-zA-Z0-9_.-]+$/;

function readStoredUserId() {
  try {
    const rawUser = localStorage.getItem('user');
    if (!rawUser) return null;
    const parsed = JSON.parse(rawUser);
    return parsed?.id || parsed?._id || parsed?.userId || null;
  } catch {
    return null;
  }
}

function getProjectId(project) {
  if (!project || typeof project !== 'object') return null;
  return project.id || project._id || project.projectId || null;
}

function extractProjectRepo(project) {
  if (!project || typeof project !== 'object') {
    return { owner: '', repoName: '', branch: '' };
  }

  const candidateFullName =
    project.repoId ||
    project.repoFullName ||
    project.repositoryFullName ||
    project.fullName ||
    project.full_name ||
    project.repository?.full_name ||
    '';

  const parsed = parseRepoFullName(candidateFullName);
  const owner = parsed?.owner || (typeof project.owner === 'string' ? project.owner.trim() : '');
  const repoName =
    parsed?.repoName || (typeof project.repoName === 'string' ? project.repoName.trim() : '');
  const branch =
    typeof project.branch === 'string' && project.branch.trim()
      ? project.branch.trim()
      : typeof project.defaultBranch === 'string' && project.defaultBranch.trim()
        ? project.defaultBranch.trim()
        : '';

  return { owner, repoName, branch };
}

function extractGitHubRepo(repo) {
  if (!repo || typeof repo !== 'object') {
    return { fullName: '', owner: '', repoName: '', branch: 'main' };
  }

  const parsed = parseRepoFullName(repo.full_name || repo.fullName || '');
  const owner = parsed?.owner || repo.owner?.login || '';
  const repoName = parsed?.repoName || repo.name || '';
  const branch = repo.default_branch || repo.defaultBranch || 'main';
  const fullName = owner && repoName ? `${owner}/${repoName}` : '';

  return { fullName, owner, repoName, branch };
}

function formatWizardErrorMessage(err, fallbackMessage) {
  if (!err) return fallbackMessage;
  if (err.errorCode === 'TOO_MANY_QUEUED_BUILDS' || err.status === 429) {
    return err.message || 'Per-user build queue limit reached (429). Wait for an active build to finish or cancel an older queued build.';
  }
  if (err.errorCode === 'BUILD_QUEUE_FULL' || err.status === 503) {
    return err.message || 'Global Docker build queue is currently at capacity (503). Please retry shortly.';
  }
  if (err.errorCode === 'REPO_MISMATCH' || err.status === 403) {
    return err.message || 'Selected repository does not match the linked SwiftDeploy project (403 REPO_MISMATCH).';
  }
  if (err.errorCode === 'PROJECT_NOT_FOUND' || err.status === 404) {
    return err.message || 'Referenced SwiftDeploy project was not found or is not accessible (404).';
  }
  if (err.errorCode === 'BUILD_ARGS_NOT_SUPPORTED') {
    return err.message || 'Build arguments are not supported for queued Docker builds.';
  }
  if (err.errorCode === 'DOCKERFILE_CONFIRMATION_REQUIRED') {
    return err.message || 'Please review the validation results and confirm proceeding before enqueueing the build.';
  }
  if (err.errorCode === 'DOCKERFILE_SECURITY_BLOCKED') {
    return err.message || 'Dockerfile failed security validation and cannot be built until blocking errors are fixed.';
  }
  return err.message || fallbackMessage;
}

function FindingList({ title, findings, variant }) {
  if (!Array.isArray(findings) || findings.length === 0) {
    return null;
  }

  const isError = variant === 'error';
  return (
    <div className={`mb-3 ${isError ? 'docker-banner-danger' : 'docker-banner-warning'}`}>
      <div className="d-flex align-items-center gap-2 fw-semibold mb-2">
        {isError ? <ShieldAlert size={16} /> : <AlertTriangle size={16} />}
        <span>
          {title} ({findings.length})
        </span>
      </div>
      <div className="d-flex flex-column gap-2">
        {findings.map((finding, idx) => (
          <div key={`${finding.ruleId || 'rule'}-${finding.lineNumber || 0}-${idx}`} className="docker-card-subtle p-2">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-1">
              <div className="d-flex flex-wrap align-items-center gap-2">
                <Badge bg={isError ? 'danger' : 'warning'} text={isError ? 'light' : 'dark'}>
                  {finding.ruleId || finding.severity || (isError ? 'Error' : 'Warning')}
                </Badge>
                {finding.target && (
                  <span className="small text-light-emphasis">{finding.target}</span>
                )}
                {Number.isFinite(finding.lineNumber) && finding.lineNumber > 0 && (
                  <span className="small text-light-emphasis">Line {finding.lineNumber}</span>
                )}
              </div>
            </div>
            <div className="small text-white">{finding.message}</div>
            {finding.linePreview && (
              <pre className="docker-terminal mt-1 mb-1 py-1 px-2 small">{finding.linePreview}</pre>
            )}
            {finding.remediation && (
              <div className="small mt-1" style={{ color: '#e9d5ff' }}>
                <strong>Remediation:</strong> {finding.remediation}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const DockerBuildWizard = ({ project = null, userId = null, onBuildEnqueued = null, onCancel = null }) => {
  const lockedProjectId = useMemo(() => getProjectId(project), [project]);
  const initialRepo = useMemo(() => extractProjectRepo(project), [project]);

  const [step, setStep] = useState(1);

  // Repository selection & Step 1 fields
  const [selectedProjectId, setSelectedProjectId] = useState(lockedProjectId || '');
  const [selectedRepoKey, setSelectedRepoKey] = useState('');
  const [owner, setOwner] = useState(initialRepo.owner);
  const [repoName, setRepoName] = useState(initialRepo.repoName);
  const [branch, setBranch] = useState(initialRepo.branch);
  const [dockerfilePath, setDockerfilePath] = useState('Dockerfile');
  const [forceRegenerate, setForceRegenerate] = useState(false);

  // Standalone source lists
  const [projectsList, setProjectsList] = useState([]);
  const [reposList, setReposList] = useState([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesNotice, setSourcesNotice] = useState(null);

  // Generation & Step 2 review/edit state
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationResult, setGenerationResult] = useState(null);
  const [dockerfileContent, setDockerfileContent] = useState('');
  const [dockerignoreContent, setDockerignoreContent] = useState('');
  const [activeEditorFile, setActiveEditorFile] = useState('dockerfile');

  // Validation state
  const [validation, setValidation] = useState(null);
  const [isValidationStale, setIsValidationStale] = useState(false);
  const [isValidating, setIsValidating] = useState(false);
  const [confirmWarnings, setConfirmWarnings] = useState(false);

  // Build enqueue options & outcome
  const [displayTag, setDisplayTag] = useState('');
  const [noCache, setNoCache] = useState(false);
  const [pull, setPull] = useState(false);
  const [isEnqueuing, setIsEnqueuing] = useState(false);
  const [enqueuedBuild, setEnqueuedBuild] = useState(null);

  // Shared error state
  const [stepError, setStepError] = useState(null);

  // Sync locked project changes
  useEffect(() => {
    if (project) {
      const nextProjectId = getProjectId(project) || '';
      const nextRepo = extractProjectRepo(project);
      setSelectedProjectId(nextProjectId);
      setOwner(nextRepo.owner);
      setRepoName(nextRepo.repoName);
      setBranch(nextRepo.branch);
    }
  }, [project]);

  // Load projects & GitHub repositories only when standalone (no project prop supplied)
  useEffect(() => {
    if (project) {
      return undefined;
    }

    let cancelled = false;
    const resolvedUserId = userId || readStoredUserId();

    const loadSources = async () => {
      setSourcesLoading(true);
      setSourcesNotice(null);

      const [projectsOutcome, reposOutcome] = await Promise.allSettled([
        getUserProjects(resolvedUserId),
        getGitHubRepositories(),
      ]);

      if (cancelled) return;

      const notices = [];
      if (projectsOutcome.status === 'fulfilled') {
        const raw = projectsOutcome.value;
        const normalizedProjects = Array.isArray(raw?.projects)
          ? raw.projects
          : Array.isArray(raw)
            ? raw
            : [];
        setProjectsList(normalizedProjects);
      } else {
        setProjectsList([]);
        notices.push('SwiftDeploy projects could not be loaded.');
      }

      if (reposOutcome.status === 'fulfilled') {
        const rawRepos = reposOutcome.value;
        const normalizedRepos = Array.isArray(rawRepos?.repositories)
          ? rawRepos.repositories
          : Array.isArray(rawRepos)
            ? rawRepos
            : [];
        setReposList(normalizedRepos);
      } else {
        setReposList([]);
        notices.push('GitHub repositories could not be loaded.');
      }

      if (notices.length > 0) {
        setSourcesNotice(`${notices.join(' ')} You can still enter owner and repository manually.`);
      }
      setSourcesLoading(false);
    };

    loadSources();
    return () => {
      cancelled = true;
    };
  }, [project, userId]);

  const effectiveProjectId = lockedProjectId || selectedProjectId || null;

  const handleSelectSwiftDeployProject = (e) => {
    const chosenId = e.target.value;
    setSelectedProjectId(chosenId);
    setSelectedRepoKey('');
    setStepError(null);

    if (!chosenId) return;
    const found = projectsList.find((item) => getProjectId(item) === chosenId);
    if (!found) return;
    const extracted = extractProjectRepo(found);
    if (extracted.owner) setOwner(extracted.owner);
    if (extracted.repoName) setRepoName(extracted.repoName);
    setBranch(extracted.branch || '');
  };

  const handleSelectGitHubRepo = (e) => {
    const fullName = e.target.value;
    setSelectedRepoKey(fullName);
    setStepError(null);

    if (!fullName) return;
    // Clear selected SwiftDeploy project so a mismatched projectId is never submitted.
    setSelectedProjectId('');
    const found = reposList.find((item) => extractGitHubRepo(item).fullName === fullName);
    const extracted = found ? extractGitHubRepo(found) : parseRepoFullName(fullName);
    if (extracted) {
      setOwner(extracted.owner || '');
      setRepoName(extracted.repoName || '');
      setBranch(extracted.branch || 'main');
    }
  };

  const handleGenerateConfig = async (e) => {
    e.preventDefault();
    setStepError(null);

    const trimmedOwner = owner.trim();
    const trimmedRepo = repoName.trim();
    const trimmedBranch = branch.trim();
    const trimmedPath = dockerfilePath.trim() || 'Dockerfile';

    if (!trimmedOwner || !SEGMENT_REGEX.test(trimmedOwner)) {
      setStepError('Enter a valid repository owner (letters, digits, _, ., -).');
      return;
    }
    if (!trimmedRepo || !SEGMENT_REGEX.test(trimmedRepo)) {
      setStepError('Enter a valid repository name (letters, digits, _, ., -).');
      return;
    }

    setIsGenerating(true);
    try {
      const result = await generateDockerConfig({
        projectId: effectiveProjectId,
        owner: trimmedOwner,
        repoName: trimmedRepo,
        branch: trimmedBranch || null,
        dockerfilePath: trimmedPath,
        forceRegenerate,
      });

      setGenerationResult(result);
      setDockerfileContent(result?.dockerfile || '');
      setDockerignoreContent(result?.dockerignore || '');
      if (result?.dockerfilePath) {
        setDockerfilePath(result.dockerfilePath);
      }
      if (result?.branch) {
        setBranch(result.branch);
      }
      setValidation(result?.validation || null);
      setIsValidationStale(!result?.validation);
      setConfirmWarnings(false);
      setEnqueuedBuild(null);
      setStep(2);
    } catch (err) {
      setStepError(formatWizardErrorMessage(err, 'Failed to generate Docker configuration.'));
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDockerfileChange = (nextValue) => {
    setDockerfileContent(nextValue);
    setIsValidationStale(true);
    setConfirmWarnings(false);
    setStepError(null);
  };

  const handleDockerignoreChange = (nextValue) => {
    setDockerignoreContent(nextValue);
    setIsValidationStale(true);
    setConfirmWarnings(false);
    setStepError(null);
  };

  const handleValidateConfig = async () => {
    setStepError(null);
    if (!dockerfileContent.trim()) {
      setStepError('Dockerfile content cannot be empty.');
      return;
    }

    setIsValidating(true);
    try {
      const result = await validateDockerConfig({
        dockerfile: dockerfileContent,
        dockerignore: dockerignoreContent,
      });
      setValidation(result);
      setIsValidationStale(false);
      setConfirmWarnings(false);
    } catch (err) {
      setStepError(formatWizardErrorMessage(err, 'Failed to validate Dockerfile configuration.'));
    } finally {
      setIsValidating(false);
    }
  };

  const hasBlockingErrors = Boolean(
    !validation ||
      (validation.errorCount ?? 0) > 0 ||
      (Array.isArray(validation.errors) && validation.errors.length > 0) ||
      (validation.isValid === false && validation.canProceedWithConfirmation !== true)
  );

  const needsUserConfirmation = Boolean(
    validation &&
      (validation.requiresUserConfirmation === true ||
        (validation.warningCount ?? 0) > 0 ||
        (Array.isArray(validation.warnings) && validation.warnings.length > 0))
  );

  const canEnqueue =
    !isGenerating &&
    !isValidating &&
    !isEnqueuing &&
    Boolean(dockerfileContent.trim()) &&
    Boolean(validation) &&
    !isValidationStale &&
    !hasBlockingErrors &&
    (!needsUserConfirmation || confirmWarnings);

  const handleEnqueueBuild = async () => {
    setStepError(null);
    if (!canEnqueue) {
      return;
    }

    setIsEnqueuing(true);
    try {
      const response = await enqueueDockerBuild({
        projectId: effectiveProjectId,
        owner: owner.trim(),
        repoName: repoName.trim(),
        branch: branch.trim() || null,
        dockerfilePath: dockerfilePath.trim() || 'Dockerfile',
        dockerfileContent,
        dockerignoreContent,
        confirmWarnings: needsUserConfirmation ? confirmWarnings : false,
        displayTag: displayTag.trim() || null,
        noCache,
        pull,
      });

      const build = response?.build ?? response;
      setEnqueuedBuild(build);
      if (typeof onBuildEnqueued === 'function') {
        onBuildEnqueued(build);
      }
    } catch (err) {
      setStepError(formatWizardErrorMessage(err, 'Failed to enqueue Docker build.'));
    } finally {
      setIsEnqueuing(false);
    }
  };

  const handleResetWizard = () => {
    setStep(1);
    setGenerationResult(null);
    setValidation(null);
    setIsValidationStale(false);
    setConfirmWarnings(false);
    setEnqueuedBuild(null);
    setStepError(null);
  };

  const technologies = Array.isArray(generationResult?.detectedStack?.technologies)
    ? generationResult.detectedStack.technologies
    : [];
  const notes = Array.isArray(generationResult?.notes) ? generationResult.notes : [];
  const baseImages = Array.isArray(generationResult?.baseImages) ? generationResult.baseImages : [];

  return (
    <Card className="docker-card">
      <Card.Body className="p-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h5 className="mb-1 text-white">Docker Build Wizard</h5>
            <div className="small" style={{ color: '#b8a3d9' }}>
              Step {step} of 2:{' '}
              {step === 1
                ? 'Select repository and generate configuration'
                : 'Review, validate, and enqueue Docker build'}
            </div>
          </div>
          <div className="d-flex align-items-center gap-2">
            {effectiveProjectId && (
              <span className="docker-badge docker-badge--info" data-testid="wizard-project-badge">
                Project: {project?.projectName || effectiveProjectId}
              </span>
            )}
            <span className={`docker-badge ${step === 1 ? 'docker-badge--info' : 'docker-badge--success'}`}>
              {step === 1 ? '1. Repository & Config' : '2. Validate & Enqueue'}
            </span>
          </div>
        </div>

        {stepError && (
          <Alert variant="danger" className="mb-3" role="alert">
            {stepError}
          </Alert>
        )}

        {enqueuedBuild && (
          <div className="docker-card-subtle p-3 mb-4" data-testid="enqueued-build-summary">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
              <div className="d-flex align-items-center gap-2 fw-semibold text-white">
                <CheckCircle2 size={18} className="text-success" />
                <span>Docker Build Enqueued</span>
              </div>
              <div className="d-flex align-items-center gap-2">
                <span className="docker-badge docker-badge--info">
                  {enqueuedBuild.status || 'Queued'}
                </span>
                {enqueuedBuild.isSimulated && (
                  <span className="docker-badge docker-badge--warning">Simulated (Non-deployable)</span>
                )}
              </div>
            </div>

            <div className="docker-banner-warning small mb-3">
              <strong>Not Yet Deployable:</strong>{' '}
              {enqueuedBuild.isSimulated
                ? 'Simulated builds never produce deployable container images.'
                : 'This build is queued and not yet deployable. Wait for build completion and verified image confirmation before deploying a container.'}
            </div>

            <Row className="g-2 small mb-3">
              <Col md={4}>
                <div className="docker-keyval-row">
                  <span className="docker-keyval-label">Build ID</span>
                  <span className="docker-keyval-value">{enqueuedBuild.buildId}</span>
                </div>
              </Col>
              <Col md={4}>
                <div className="docker-keyval-row">
                  <span className="docker-keyval-label">Repository</span>
                  <span className="docker-keyval-value">
                    {enqueuedBuild.owner}/{enqueuedBuild.repoName} ({enqueuedBuild.branch || 'default'})
                  </span>
                </div>
              </Col>
              <Col md={4}>
                <div className="docker-keyval-row">
                  <span className="docker-keyval-label">Deployable</span>
                  <span className="docker-keyval-value">
                    {isDockerBuildDeployable(enqueuedBuild) ? 'Yes' : 'No'}
                  </span>
                </div>
              </Col>
            </Row>

            <div className="d-flex flex-wrap gap-2">
              <Button variant="outline-light" size="sm" onClick={handleResetWizard}>
                Configure Another Build
              </Button>
              {typeof onCancel === 'function' && (
                <Button variant="outline-secondary" size="sm" onClick={onCancel}>
                  Done
                </Button>
              )}
            </div>
          </div>
        )}

        {step === 1 && (
          <Form onSubmit={handleGenerateConfig}>
            {!project && (
              <div className="docker-card-subtle p-3 mb-3">
                <div className="d-flex align-items-center justify-content-between mb-2">
                  <span className="fw-semibold small text-white">Choose an Existing Source (Optional)</span>
                  {sourcesLoading && <Spinner animation="border" size="sm" variant="light" />}
                </div>
                {sourcesNotice && (
                  <div className="small mb-2" style={{ color: '#fbbf24' }}>
                    {sourcesNotice}
                  </div>
                )}
                <Row className="g-3">
                  <Col md={6}>
                    <Form.Group controlId="wizard-project-select">
                      <Form.Label className="small text-light-emphasis">SwiftDeploy Project</Form.Label>
                      <Form.Select
                        className="docker-input"
                        value={selectedProjectId}
                        onChange={handleSelectSwiftDeployProject}
                        disabled={sourcesLoading}
                      >
                        <option value="">-- Select SwiftDeploy project --</option>
                        {projectsList.map((proj) => {
                          const id = getProjectId(proj);
                          if (!id) return null;
                          const label = proj.projectName || proj.name || id;
                          const repoSuffix = proj.repoId ? ` (${proj.repoId})` : '';
                          return (
                            <option key={id} value={id}>
                              {label}
                              {repoSuffix}
                            </option>
                          );
                        })}
                      </Form.Select>
                    </Form.Group>
                  </Col>
                  <Col md={6}>
                    <Form.Group controlId="wizard-github-select">
                      <Form.Label className="small text-light-emphasis">GitHub Repository</Form.Label>
                      <Form.Select
                        className="docker-input"
                        value={selectedRepoKey}
                        onChange={handleSelectGitHubRepo}
                        disabled={sourcesLoading}
                      >
                        <option value="">-- Select GitHub repository --</option>
                        {reposList.map((repo) => {
                          const extracted = extractGitHubRepo(repo);
                          if (!extracted.fullName) return null;
                          return (
                            <option key={repo.id || extracted.fullName} value={extracted.fullName}>
                              {extracted.fullName}
                            </option>
                          );
                        })}
                      </Form.Select>
                    </Form.Group>
                  </Col>
                </Row>
              </div>
            )}

            <Row className="g-3 mb-3">
              <Col md={6}>
                <Form.Group controlId="wizard-owner-input">
                  <Form.Label className="small text-light-emphasis">Repository Owner</Form.Label>
                  <Form.Control
                    type="text"
                    className="docker-input"
                    placeholder="e.g. octocat"
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    required
                  />
                </Form.Group>
              </Col>
              <Col md={6}>
                <Form.Group controlId="wizard-repo-input">
                  <Form.Label className="small text-light-emphasis">Repository Name</Form.Label>
                  <Form.Control
                    type="text"
                    className="docker-input"
                    placeholder="e.g. hello-world"
                    value={repoName}
                    onChange={(e) => setRepoName(e.target.value)}
                    required
                  />
                </Form.Group>
              </Col>
              <Col md={6}>
                <Form.Group controlId="wizard-branch-input">
                  <Form.Label className="small text-light-emphasis">
                    <GitBranch size={14} className="me-1" />
                    Branch
                  </Form.Label>
                  <Form.Control
                    type="text"
                    className="docker-input"
                    placeholder="Default repository branch if omitted"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                  />
                </Form.Group>
              </Col>
              <Col md={6}>
                <Form.Group controlId="wizard-dockerfile-path-input">
                  <Form.Label className="small text-light-emphasis">
                    <FileCode2 size={14} className="me-1" />
                    Dockerfile Path
                  </Form.Label>
                  <Form.Control
                    type="text"
                    className="docker-input"
                    placeholder="Dockerfile"
                    value={dockerfilePath}
                    onChange={(e) => setDockerfilePath(e.target.value)}
                  />
                </Form.Group>
              </Col>
            </Row>

            <Form.Group controlId="wizard-force-regenerate" className="mb-4">
              <Form.Check
                type="checkbox"
                label="Force regenerate Dockerfile and .dockerignore (ignore existing repository config files)"
                checked={forceRegenerate}
                onChange={(e) => setForceRegenerate(e.target.checked)}
              />
            </Form.Group>

            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
              <div>
                {typeof onCancel === 'function' && (
                  <Button variant="outline-light" type="button" onClick={onCancel}>
                    Cancel
                  </Button>
                )}
              </div>
              <Button type="submit" className="docker-btn-primary" disabled={isGenerating}>
                {isGenerating ? (
                  <>
                    <Spinner animation="border" size="sm" className="me-2" />
                    Generating Configuration...
                  </>
                ) : (
                  <>
                    <RefreshCw size={15} className="me-2" />
                    Generate Configuration
                  </>
                )}
              </Button>
            </div>
          </Form>
        )}

        {step === 2 && generationResult && (
          <div>
            {/* Detected Stack & Generation Source Summary */}
            <div className="docker-card-subtle p-3 mb-3">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="d-flex align-items-center gap-2 fw-semibold text-white">
                  <Cpu size={16} />
                  <span>Detected Stack & Generation Source</span>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  <span
                    className={`docker-badge ${
                      generationResult.usedAiFallback ? 'docker-badge--info' : 'docker-badge--success'
                    }`}
                  >
                    {generationResult.usedAiFallback ? 'AI Fallback Used' : 'Standard Generator'}
                  </span>
                  {generationResult.exposedPort && (
                    <span className="docker-badge docker-badge--neutral">
                      Port {generationResult.exposedPort}
                    </span>
                  )}
                </div>
              </div>

              <Row className="g-2 mb-2">
                <Col sm={6} lg={3}>
                  <div className="docker-stat-tile">
                    <div className="docker-stat-label">Project Type</div>
                    <div className="docker-stat-value fs-6">
                      {generationResult.detectedStack?.projectType || 'Unknown'}
                    </div>
                    <div className="docker-stat-meta">
                      {generationResult.detectedStack?.language || 'Language not detected'}
                    </div>
                  </div>
                </Col>
                <Col sm={6} lg={3}>
                  <div className="docker-stat-tile">
                    <div className="docker-stat-label">Framework</div>
                    <div className="docker-stat-value fs-6">
                      {generationResult.detectedStack?.framework ||
                        generationResult.detectedStack?.backendFramework ||
                        'None'}
                    </div>
                    <div className="docker-stat-meta">
                      {generationResult.detectedStack?.packageManager ||
                        generationResult.detectedStack?.buildTool ||
                        'Default tooling'}
                    </div>
                  </div>
                </Col>
                <Col sm={6} lg={3}>
                  <div className="docker-stat-tile">
                    <div className="docker-stat-label">Dockerfile Source</div>
                    <div className="docker-stat-value fs-6">
                      {generationResult.dockerfileSource || 'Generated'}
                    </div>
                    <div className="docker-stat-meta">
                      Repo file existed: {generationResult.dockerfileExistsInRepo ? 'Yes' : 'No'}
                    </div>
                  </div>
                </Col>
                <Col sm={6} lg={3}>
                  <div className="docker-stat-tile">
                    <div className="docker-stat-label">.dockerignore Source</div>
                    <div className="docker-stat-value fs-6">
                      {generationResult.dockerignoreSource || 'Generated'}
                    </div>
                    <div className="docker-stat-meta">
                      Repo file existed: {generationResult.dockerignoreExistsInRepo ? 'Yes' : 'No'}
                    </div>
                  </div>
                </Col>
              </Row>

              {technologies.length > 0 && (
                <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
                  <span className="small text-light-emphasis">Technologies:</span>
                  {technologies.map((tech) => (
                    <Badge key={tech} bg="secondary">
                      {tech}
                    </Badge>
                  ))}
                </div>
              )}

              {baseImages.length > 0 && (
                <div className="small mt-2 text-light-emphasis">
                  Base Images: {baseImages.join(', ')}
                </div>
              )}

              {notes.length > 0 && (
                <ul className="small mb-0 mt-2 ps-3" style={{ color: '#e9d5ff' }}>
                  {notes.map((note, idx) => (
                    <li key={`${idx}-${note}`}>{note}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Editable Dockerfile and .dockerignore + Syntax Preview */}
            <div className="docker-card-subtle p-3 mb-3">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                <div className="d-flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={activeEditorFile === 'dockerfile' ? 'primary' : 'outline-light'}
                    className={activeEditorFile === 'dockerfile' ? 'docker-btn-primary' : ''}
                    onClick={() => setActiveEditorFile('dockerfile')}
                  >
                    Dockerfile
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={activeEditorFile === 'dockerignore' ? 'primary' : 'outline-light'}
                    className={activeEditorFile === 'dockerignore' ? 'docker-btn-primary' : ''}
                    onClick={() => setActiveEditorFile('dockerignore')}
                  >
                    .dockerignore
                  </Button>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant="outline-light"
                  onClick={handleValidateConfig}
                  disabled={isValidating}
                >
                  {isValidating ? (
                    <>
                      <Spinner animation="border" size="sm" className="me-1" />
                      Validating...
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={14} className="me-1" />
                      Validate Configuration
                    </>
                  )}
                </Button>
              </div>

              {activeEditorFile === 'dockerfile' ? (
                <Row className="g-3">
                  <Col lg={6}>
                    <Form.Group controlId="wizard-dockerfile-editor">
                      <Form.Label className="small text-light-emphasis">
                        Edit Dockerfile ({dockerfilePath || 'Dockerfile'})
                      </Form.Label>
                      <Form.Control
                        as="textarea"
                        rows={12}
                        className="docker-input font-monospace small"
                        value={dockerfileContent}
                        onChange={(e) => handleDockerfileChange(e.target.value)}
                      />
                    </Form.Group>
                  </Col>
                  <Col lg={6}>
                    <div className="small text-light-emphasis mb-2">Syntax Preview</div>
                    <ConfigViewer content={dockerfileContent} fileName="Dockerfile" height="300px" />
                  </Col>
                </Row>
              ) : (
                <Row className="g-3">
                  <Col lg={6}>
                    <Form.Group controlId="wizard-dockerignore-editor">
                      <Form.Label className="small text-light-emphasis">Edit .dockerignore</Form.Label>
                      <Form.Control
                        as="textarea"
                        rows={12}
                        className="docker-input font-monospace small"
                        value={dockerignoreContent}
                        onChange={(e) => handleDockerignoreChange(e.target.value)}
                      />
                    </Form.Group>
                  </Col>
                  <Col lg={6}>
                    <div className="small text-light-emphasis mb-2">Syntax Preview</div>
                    <ConfigViewer content={dockerignoreContent} fileName=".dockerignore" height="300px" />
                  </Col>
                </Row>
              )}
            </div>

            {/* Validation Results */}
            {isValidationStale && (
              <div className="docker-banner-warning small mb-3" data-testid="validation-stale-banner">
                <strong>Validation Outdated:</strong> You edited the configuration files. Click{' '}
                <strong>Validate Configuration</strong> before enqueueing a build.
              </div>
            )}

            {validation && (
              <div className="mb-3" data-testid="validation-results">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                  <div className="d-flex align-items-center gap-2">
                    <span
                      className={`docker-badge ${
                        hasBlockingErrors
                          ? 'docker-badge--danger'
                          : (validation.warningCount ?? validation.warnings?.length ?? 0) > 0
                            ? 'docker-badge--warning'
                            : 'docker-badge--success'
                      }`}
                    >
                      {hasBlockingErrors
                        ? 'Validation Failed (Blocking Errors)'
                        : (validation.warningCount ?? validation.warnings?.length ?? 0) > 0
                          ? 'Warnings Require Confirmation'
                          : 'Validation Passed'}
                    </span>
                  </div>
                  {validation.summary && (
                    <span className="small text-light-emphasis">{validation.summary}</span>
                  )}
                </div>

                <FindingList title="Blocking Security Errors" findings={validation.errors} variant="error" />
                <FindingList title="Security Warnings" findings={validation.warnings} variant="warning" />
              </div>
            )}

            {/* Build Options & Explicit Confirmation */}
            <div className="docker-card-subtle p-3 mb-3">
              <Row className="g-3 align-items-end mb-3">
                <Col md={6}>
                  <Form.Group controlId="wizard-display-tag-input">
                    <Form.Label className="small text-light-emphasis">Display Tag (Optional)</Form.Label>
                    <Form.Control
                      type="text"
                      className="docker-input"
                      placeholder="e.g. v1.0.0"
                      value={displayTag}
                      onChange={(e) => setDisplayTag(e.target.value)}
                    />
                  </Form.Group>
                </Col>
                <Col md={3}>
                  <Form.Check
                    id="wizard-no-cache-checkbox"
                    type="checkbox"
                    label="No Cache (--no-cache)"
                    checked={noCache}
                    onChange={(e) => setNoCache(e.target.checked)}
                  />
                </Col>
                <Col md={3}>
                  <Form.Check
                    id="wizard-pull-checkbox"
                    type="checkbox"
                    label="Pull Base Image (--pull)"
                    checked={pull}
                    onChange={(e) => setPull(e.target.checked)}
                  />
                </Col>
              </Row>

              {needsUserConfirmation && (
                <Form.Group controlId="wizard-confirm-warnings">
                  <Form.Check
                    type="checkbox"
                    label="I have reviewed the Dockerfile and any warnings, and confirm proceeding with this Docker build."
                    checked={confirmWarnings}
                    disabled={isValidationStale || hasBlockingErrors}
                    onChange={(e) => setConfirmWarnings(e.target.checked)}
                  />
                </Form.Group>
              )}
            </div>

            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
              <Button
                type="button"
                variant="outline-light"
                onClick={() => {
                  setStep(1);
                  setStepError(null);
                }}
                disabled={isValidating || isEnqueuing}
              >
                <ArrowLeft size={15} className="me-1" />
                Back to Repository
              </Button>

              <Button
                type="button"
                className="docker-btn-primary"
                onClick={handleEnqueueBuild}
                disabled={!canEnqueue}
              >
                {isEnqueuing ? (
                  <>
                    <Spinner animation="border" size="sm" className="me-2" />
                    Enqueueing Build...
                  </>
                ) : (
                  <>
                    <Play size={15} className="me-2" />
                    Enqueue Build
                  </>
                )}
              </Button>
            </div>
          </div>
        )}
      </Card.Body>
    </Card>
  );
};

export default DockerBuildWizard;
