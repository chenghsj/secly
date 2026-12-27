import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLI_LOGIN_COMMAND } from '#/lib/product'
import { createVariablesReadBootstrapLoader } from '#/features/variables/read-model/variables-read-bootstrap'

const mocks = vi.hoisted(() => ({
  getManageableRepositories: vi.fn(),
  getRepositoryEnvironments: vi.fn(),
  getRepositorySecrets: vi.fn(),
  getRepositoryVariables: vi.fn(),
  getSecretsByEnvironment: vi.fn(),
  getVariablesByEnvironment: vi.fn(),
  redirect: vi.fn((value: { to: string }) => value),
  refreshLocalGhAuthStatus: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  redirect: mocks.redirect,
}))

const loadVariablesReadBootstrap = createVariablesReadBootstrapLoader({
  getEnvironmentSecrets: vi.fn(),
  getEnvironmentVariables: vi.fn(),
  getManageableRepositories: mocks.getManageableRepositories,
  getRepositoryEnvironments: mocks.getRepositoryEnvironments,
  getRepositorySecrets: mocks.getRepositorySecrets,
  getRepositoryVariables: mocks.getRepositoryVariables,
  getSecretsByEnvironment: mocks.getSecretsByEnvironment,
  getVariablesByEnvironment: mocks.getVariablesByEnvironment,
  refreshAuthStatus: mocks.refreshLocalGhAuthStatus,
})

function createAuthStatus(authenticated = true) {
  return {
    activeAccount: authenticated
      ? {
          active: true,
          gitProtocol: 'https',
          host: 'github.com',
          login: 'cheng',
          scopes: ['repo', 'workflow'],
          state: 'success',
          tokenSource: 'keyring',
        }
      : null,
    authenticated,
    cliLoginCommand: CLI_LOGIN_COMMAND,
    ghInstalled: true,
    ghLoginCommand: 'gh auth login --web',
    installUrl: 'https://cli.github.com',
    issues: [],
    knownAccounts: [],
    statusCommand: 'gh auth status --json hosts',
  }
}

function createRepositories() {
  return [
    {
      canManageVariables: true,
      isPrivate: false,
      name: 'foo',
      nameWithOwner: 'cheng/foo',
      ownerLogin: 'cheng',
      updatedAt: '2026-04-20T00:00:00Z',
      url: 'https://github.com/cheng/foo',
      visibility: 'public',
    },
    {
      canManageVariables: true,
      isPrivate: false,
      name: 'bar',
      nameWithOwner: 'cheng/bar',
      ownerLogin: 'cheng',
      updatedAt: '2026-04-21T00:00:00Z',
      url: 'https://github.com/cheng/bar',
      visibility: 'public',
    },
  ]
}

function createEnvironments() {
  return ['preview', 'production'].map((name) => ({
    createdAt: '2026-04-19T00:00:00Z',
    htmlUrl: `https://github.com/cheng/foo/environments/${name}`,
    name,
    protectionRulesCount: 0,
    secretCount: null,
    updatedAt: '2026-04-20T00:00:00Z',
    variableCount: null,
  }))
}

type ByEnvironmentRequest = {
  data: { environmentNames: string[]; repository: string }
}

beforeEach(() => {
  vi.clearAllMocks()

  mocks.refreshLocalGhAuthStatus.mockResolvedValue(createAuthStatus())
  mocks.getManageableRepositories.mockResolvedValue(createRepositories())
  mocks.getRepositoryVariables.mockResolvedValue([
    {
      createdAt: '2026-04-19T00:00:00Z',
      name: 'API_URL',
      updatedAt: '2026-04-20T00:00:00Z',
      value: 'https://example.com',
    },
  ])
  mocks.getRepositorySecrets.mockResolvedValue([
    {
      name: 'API_TOKEN',
      updatedAt: '2026-04-20T00:00:00Z',
      visibility: 'private',
    },
  ])
  mocks.getRepositoryEnvironments.mockResolvedValue(createEnvironments())
  // Only production has a variable, and only preview has a secret.
  mocks.getVariablesByEnvironment.mockImplementation(
    async ({ data }: ByEnvironmentRequest) =>
      data.environmentNames.map((environmentName) => ({
        environmentName,
        variables:
          environmentName === 'production'
            ? [
                {
                  createdAt: '2026-04-19T00:00:00Z',
                  name: 'FEATURE_FLAG',
                  updatedAt: '2026-04-20T00:00:00Z',
                  value: 'enabled',
                },
              ]
            : [],
      })),
  )
  mocks.getSecretsByEnvironment.mockImplementation(
    async ({ data }: ByEnvironmentRequest) =>
      data.environmentNames.map((environmentName) => ({
        environmentName,
        secrets:
          environmentName === 'preview'
            ? [
                {
                  name: 'PREVIEW_TOKEN',
                  updatedAt: '2026-04-20T00:00:00Z',
                  visibility: 'selected',
                },
              ]
            : [],
      })),
  )
})

describe('loadVariablesReadBootstrap', () => {
  it('redirects unauthenticated users to connect even though early reads fail', async () => {
    mocks.refreshLocalGhAuthStatus.mockResolvedValue(createAuthStatus(false))
    mocks.getManageableRepositories.mockRejectedValue(new Error('signed out'))
    mocks.getRepositoryVariables.mockRejectedValue(new Error('signed out'))

    await expect(
      loadVariablesReadBootstrap({
        repository: 'cheng/foo',
        scope: 'repository-variables',
      }),
    ).rejects.toEqual({ to: '/connect' })

    expect(mocks.redirect).toHaveBeenCalledWith({ to: '/connect' })
  })

  it('starts every read that the URL already names before the auth check settles', async () => {
    mocks.refreshLocalGhAuthStatus.mockReturnValue(new Promise(() => {}))

    void loadVariablesReadBootstrap({
      environment: 'production',
      repository: 'cheng/foo',
      scope: 'environment-variables',
    })

    expect(mocks.getManageableRepositories).toHaveBeenCalledTimes(1)
    expect(mocks.getRepositoryEnvironments).toHaveBeenCalledTimes(1)
    expect(mocks.getVariablesByEnvironment).toHaveBeenCalledWith({
      data: { environmentNames: ['production'], repository: 'cheng/foo' },
    })
  })

  it('ignores a failed read of a requested repository that is not manageable', async () => {
    mocks.getRepositoryVariables.mockImplementation(
      async ({ data }: { data: { repository: string } }) => {
        if (data.repository === 'someone/else') {
          throw new Error('HTTP 404')
        }

        return []
      },
    )

    const data = await loadVariablesReadBootstrap({
      repository: 'someone/else',
      scope: 'repository-variables',
    })

    expect(data.initialRepository).toBe('cheng/foo')
    expect(data.repositoryVariablesRepository).toBe('cheng/foo')
  })

  it('preloads repository variables for the requested repository scope', async () => {
    const data = await loadVariablesReadBootstrap({
      repository: 'cheng/bar',
      scope: 'repository-variables',
    })

    expect(mocks.getRepositoryVariables).toHaveBeenCalledWith({
      data: {
        repository: 'cheng/bar',
      },
    })
    expect(mocks.getRepositorySecrets).not.toHaveBeenCalled()
    expect(mocks.getRepositoryEnvironments).not.toHaveBeenCalled()
    expect(data.initialRepository).toBe('cheng/bar')
    expect(data.repositoryVariablesRepository).toBe('cheng/bar')
    expect(data.repositoryVariables).toHaveLength(1)
  })

  it('preloads repository secrets for the repository secrets scope', async () => {
    const data = await loadVariablesReadBootstrap({
      repository: 'cheng/foo',
      scope: 'repository-secrets',
    })

    expect(mocks.getRepositorySecrets).toHaveBeenCalledWith({
      data: {
        repository: 'cheng/foo',
      },
    })
    expect(mocks.getRepositoryVariables).not.toHaveBeenCalled()
    expect(mocks.getRepositoryEnvironments).not.toHaveBeenCalled()
    expect(data.repositorySecretsRepository).toBe('cheng/foo')
    expect(data.repositorySecrets).toHaveLength(1)
  })

  it('falls back to the first available repository and first populated environment for environment variables', async () => {
    const data = await loadVariablesReadBootstrap({
      environment: 'missing-env',
      repository: 'cheng/missing',
      scope: 'environment-variables',
    })

    expect(mocks.getVariablesByEnvironment).toHaveBeenLastCalledWith({
      data: {
        environmentNames: ['preview', 'production'],
        repository: 'cheng/foo',
      },
    })
    expect(data.initialRepository).toBe('cheng/foo')
    expect(data.environmentsRepository).toBe('cheng/foo')
    expect(data.environments.map(({ variableCount }) => variableCount)).toEqual(
      [0, 1],
    )
    expect(data.environmentVariablesKey).toBe('cheng/foo:production')
    expect(data.environmentVariables).toHaveLength(1)
  })

  it('shows a requested environment without counting the others', async () => {
    const data = await loadVariablesReadBootstrap({
      environment: 'preview',
      repository: 'cheng/foo',
      scope: 'environment-variables',
    })

    expect(mocks.getVariablesByEnvironment).toHaveBeenCalledTimes(1)
    expect(mocks.getVariablesByEnvironment).toHaveBeenCalledWith({
      data: { environmentNames: ['preview'], repository: 'cheng/foo' },
    })
    expect(data.environments.map(({ variableCount }) => variableCount)).toEqual(
      [0, null],
    )
    expect(data.environmentVariablesKey).toBe('cheng/foo:preview')
    expect(data.environmentVariables).toEqual([])
  })

  it('does not select an environment when every environment is empty', async () => {
    mocks.getRepositoryEnvironments.mockResolvedValue(
      createEnvironments().slice(0, 1),
    )

    const data = await loadVariablesReadBootstrap({
      repository: 'cheng/foo',
      scope: 'environment-variables',
    })

    expect(data.environmentsRepository).toBe('cheng/foo')
    expect(data.environmentVariablesKey).toBe('')
    expect(data.environmentVariables).toEqual([])
  })

  it('preloads environment secrets for the resolved environment secret scope', async () => {
    const data = await loadVariablesReadBootstrap({
      environment: 'missing',
      repository: 'cheng/foo',
      scope: 'environment-secrets',
    })

    expect(mocks.getRepositoryEnvironments).toHaveBeenCalledWith({
      data: {
        repository: 'cheng/foo',
      },
    })
    expect(mocks.getVariablesByEnvironment).not.toHaveBeenCalled()
    expect(data.environmentSecretsKey).toBe('cheng/foo:preview')
    expect(data.environmentSecrets).toHaveLength(1)
  })
})
