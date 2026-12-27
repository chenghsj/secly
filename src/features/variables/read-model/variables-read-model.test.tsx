// @vitest-environment jsdom

import { act, render, waitFor } from '@testing-library/react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLI_LOGIN_COMMAND } from '#/lib/product'
import type { VariablesSearch } from '#/lib/variables-route-search'
import { enMessages } from '#/messages/en'
import type { GhEnvironmentSummary } from '#/server/gh-actions-settings.server'
import type {
  VariablesReadBootstrap,
  VariablesReadModel,
  VariablesReadSource,
} from './variables-read-model'
import {
  VariablesReadModelProvider,
  useVariablesReadModel,
} from './variables-read-model'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, reject, resolve }
}

function createRepository(name: string) {
  return {
    canManageVariables: true,
    isPrivate: false,
    name: name.split('/')[1] ?? name,
    nameWithOwner: name,
    ownerLogin: name.split('/')[0] ?? 'cheng',
    updatedAt: '2026-08-28T00:00:00Z',
    url: `https://github.com/${name}`,
    visibility: 'public',
  }
}

function createEnvironment(
  name: string,
  entryCount: number | null = 1,
): GhEnvironmentSummary {
  return {
    createdAt: '2026-08-28T00:00:00Z',
    htmlUrl: `https://github.com/cheng/secly/environments/${name}`,
    name,
    protectionRulesCount: 0,
    secretCount: entryCount,
    updatedAt: '2026-08-28T00:00:00Z',
    variableCount: entryCount,
  }
}

function createBootstrap(repository = 'cheng/current'): VariablesReadBootstrap {
  return {
    environmentSecrets: [],
    environmentSecretsKey: '',
    environmentVariables: [],
    environmentVariablesKey: '',
    environments: [],
    environmentsRepository: '',
    initialRepository: repository,
    repositories: [
      createRepository('cheng/current'),
      createRepository('cheng/other'),
    ],
    repositorySecrets: [],
    repositorySecretsRepository: '',
    repositoryVariables: [
      {
        createdAt: '2026-08-28T00:00:00Z',
        name: 'CURRENT',
        updatedAt: '2026-08-28T00:00:00Z',
        value: 'current',
      },
    ],
    repositoryVariablesRepository: repository,
    status: {
      activeAccount: {
        active: true,
        gitProtocol: 'https',
        host: 'github.com',
        login: 'cheng',
        scopes: ['repo', 'workflow'],
        state: 'success',
        tokenSource: 'keyring',
      },
      authenticated: true,
      cliLoginCommand: CLI_LOGIN_COMMAND,
      ghInstalled: true,
      ghLoginCommand: 'gh auth login --web',
      installUrl: 'https://cli.github.com',
      issues: [],
      knownAccounts: [],
      statusCommand: 'gh auth status --json hosts',
    },
  }
}

function createSource(
  overrides: Partial<VariablesReadSource> = {},
): VariablesReadSource {
  return {
    getEnvironmentSecrets: vi.fn().mockResolvedValue([]),
    getEnvironmentVariables: vi.fn().mockResolvedValue([]),
    getManageableRepositories: vi
      .fn()
      .mockResolvedValue([
        createRepository('cheng/current'),
        createRepository('cheng/other'),
      ]),
    getRepositoryEnvironments: vi.fn().mockResolvedValue([]),
    getRepositorySecrets: vi.fn().mockResolvedValue([]),
    getRepositoryVariables: vi.fn().mockResolvedValue([]),
    getSecretsByEnvironment: vi.fn<
      VariablesReadSource['getSecretsByEnvironment']
    >(async ({ data }) =>
      data.environmentNames.map((environmentName) => ({
        environmentName,
        secrets: [],
      })),
    ),
    getVariablesByEnvironment: vi.fn<
      VariablesReadSource['getVariablesByEnvironment']
    >(async ({ data }) =>
      data.environmentNames.map((environmentName) => ({
        environmentName,
        variables: [],
      })),
    ),
    ...overrides,
  }
}

function createVariable(name: string) {
  return {
    createdAt: '2026-08-28T00:00:00Z',
    name,
    updatedAt: '2026-08-28T00:00:00Z',
    value: name.toLowerCase(),
  }
}

// Every environment is empty except production.
const listProductionVariables: VariablesReadSource['getVariablesByEnvironment'] =
  async ({ data }) =>
    data.environmentNames.map((environmentName) => ({
      environmentName,
      variables:
        environmentName === 'production' ? [createVariable('ONLY')] : [],
    }))

function ReadModelProbe({
  onChange,
}: {
  onChange: (model: VariablesReadModel) => void
}) {
  const model = useVariablesReadModel()
  useEffect(() => onChange(model), [model, onChange])
  return null
}

function createHarness({
  bootstrap = createBootstrap(),
  initialSearch = { scope: 'repository-variables' },
  source = createSource(),
}: {
  bootstrap?: VariablesReadBootstrap
  initialSearch?: VariablesSearch
  source?: VariablesReadSource
} = {}) {
  let model: VariablesReadModel | null = null
  let currentSearch = initialSearch
  const onModelChange = (nextModel: VariablesReadModel) => {
    model = nextModel
  }

  function Harness({ children }: { children?: ReactNode }) {
    const [search, setSearch] = useState(initialSearch)
    currentSearch = search
    const navigate = async ({
      search: updateSearch,
    }: {
      replace?: boolean
      resetScroll?: boolean
      search: (previous: VariablesSearch) => VariablesSearch
    }) => {
      setSearch((previous) => updateSearch(previous))
    }

    return (
      <VariablesReadModelProvider
        allowSnapshotRestore={false}
        authIdentity="github.com:cheng"
        bootstrap={bootstrap}
        messages={enMessages.variables}
        navigate={navigate}
        search={search}
        source={source}
      >
        <ReadModelProbe onChange={onModelChange} />
        {children}
      </VariablesReadModelProvider>
    )
  }

  const rendered = render(<Harness />)

  return {
    getModel: () => {
      if (model === null) throw new Error('read model is not ready')
      return model
    },
    getSearch: () => currentSearch,
    source,
    unmount: rendered.unmount,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('VariablesReadModel public interface', () => {
  it('prefetches the complete target without changing URL or visible state', async () => {
    const source = createSource({
      getEnvironmentSecrets: vi
        .fn()
        .mockResolvedValue([
          { name: 'TOKEN', updatedAt: '2026-08-28', visibility: 'all' },
        ]),
      getRepositoryEnvironments: vi
        .fn()
        .mockResolvedValue([createEnvironment('preview')]),
    })
    const harness = createHarness({ source })
    const initialTarget = harness.getModel().state.target

    await act(() =>
      harness.getModel().show(
        {
          environment: 'preview',
          repository: 'cheng/other',
          scope: 'environment-secrets',
        },
        { mode: 'prefetch' },
      ),
    )

    expect(source.getRepositoryEnvironments).toHaveBeenCalledWith({
      data: { repository: 'cheng/other' },
      signal: expect.any(AbortSignal),
    })
    expect(source.getEnvironmentSecrets).toHaveBeenCalledWith({
      data: {
        environmentName: 'preview',
        repository: 'cheng/other',
      },
      signal: expect.any(AbortSignal),
    })
    expect(harness.getSearch()).toEqual({ scope: 'repository-variables' })
    expect(harness.getModel().state.target).toEqual(initialTarget)
    expect(harness.getModel().state.activity).toEqual({
      isRefreshingEntries: false,
      isRefreshingEnvironments: false,
      isRefreshingRepositories: false,
    })
  })

  it('dedupes identical prefetches and aborts a stale target switch', async () => {
    const first = createDeferred<ReturnType<typeof createEnvironment>[]>()
    const second = createDeferred<ReturnType<typeof createEnvironment>[]>()
    const seenSignals: AbortSignal[] = []
    const source = createSource({
      getRepositoryEnvironments: vi.fn(({ data, signal }) => {
        seenSignals.push(signal as AbortSignal)
        return data.repository === 'cheng/other'
          ? first.promise
          : second.promise
      }),
    })
    const harness = createHarness({ source })
    const target = {
      environment: 'preview',
      repository: 'cheng/other',
      scope: 'environment-secrets' as const,
    }

    let duplicateOne!: Promise<void>
    let duplicateTwo!: Promise<void>
    act(() => {
      duplicateOne = harness.getModel().show(target, { mode: 'prefetch' })
      duplicateTwo = harness.getModel().show(target, { mode: 'prefetch' })
    })
    expect(source.getRepositoryEnvironments).toHaveBeenCalledTimes(1)

    let newer!: Promise<void>
    act(() => {
      newer = harness.getModel().show(
        {
          environment: 'production',
          repository: 'cheng/current',
          scope: 'environment-secrets',
        },
        { mode: 'prefetch' },
      )
    })
    expect(seenSignals[0]?.aborted).toBe(true)
    first.resolve([createEnvironment('preview')])
    second.resolve([createEnvironment('production')])
    await act(async () => {
      await Promise.all([duplicateOne, duplicateTwo, newer])
    })
  })

  it('awaits a forced repository fallback through the replacement entries', async () => {
    const entries =
      createDeferred<
        Awaited<ReturnType<VariablesReadSource['getRepositoryVariables']>>
      >()
    const source = createSource({
      getManageableRepositories: vi
        .fn()
        .mockResolvedValue([createRepository('cheng/other')]),
      getRepositoryVariables: vi.fn().mockReturnValue(entries.promise),
    })
    const harness = createHarness({ source })
    let settled = false
    let refreshPromise!: Promise<void>

    act(() => {
      refreshPromise = harness
        .getModel()
        .refresh()
        .then(() => {
          settled = true
        })
    })

    await waitFor(() => {
      expect(source.getRepositoryVariables).toHaveBeenCalledWith({
        data: { repository: 'cheng/other' },
        signal: expect.any(AbortSignal),
      })
    })
    expect(settled).toBe(false)
    expect(harness.getModel().state.activity.isRefreshingRepositories).toBe(
      true,
    )

    entries.resolve([
      {
        createdAt: '2026-08-28',
        name: 'FALLBACK',
        updatedAt: '2026-08-28',
        value: 'loaded',
      },
    ])
    await act(() => refreshPromise)

    expect(harness.getModel().state.target.repository).toBe('cheng/other')
    expect(harness.getModel().state.entries[0]?.name).toBe('FALLBACK')
    expect(harness.getModel().state.activity.isRefreshingRepositories).toBe(
      false,
    )
  })

  it('bypasses a prefetched cache entry during refresh', async () => {
    const getRepositoryVariables = vi
      .fn()
      .mockResolvedValueOnce([
        {
          createdAt: '2026-08-28',
          name: 'PREFETCHED',
          updatedAt: '2026-08-28',
          value: 'old',
        },
      ])
      .mockResolvedValueOnce([
        {
          createdAt: '2026-08-28',
          name: 'FRESH',
          updatedAt: '2026-08-28',
          value: 'new',
        },
      ])
    const harness = createHarness({
      source: createSource({ getRepositoryVariables }),
    })

    await act(() =>
      harness
        .getModel()
        .show(
          { repository: 'cheng/other', scope: 'repository-variables' },
          { mode: 'prefetch' },
        ),
    )
    await act(() =>
      harness
        .getModel()
        .show({ repository: 'cheng/other', scope: 'repository-variables' }),
    )
    await waitFor(() =>
      expect(harness.getModel().state.target.repository).toBe('cheng/other'),
    )
    expect(harness.getModel().state.entries[0]?.name).toBe('PREFETCHED')

    await act(() => harness.getModel().refresh())

    expect(getRepositoryVariables).toHaveBeenCalledTimes(2)
    expect(harness.getModel().state.entries[0]?.name).toBe('FRESH')
  })

  it('fans out global search and aborts it when cleared', async () => {
    const pendingSecrets =
      createDeferred<
        Awaited<ReturnType<VariablesReadSource['getRepositorySecrets']>>
      >()
    let secretSignal: AbortSignal | undefined
    const source = createSource({
      getRepositoryEnvironments: vi
        .fn()
        .mockResolvedValue([createEnvironment('preview')]),
      getRepositorySecrets: vi.fn(({ signal }) => {
        secretSignal = signal
        return pendingSecrets.promise
      }),
      getRepositoryVariables: vi.fn().mockResolvedValue([
        {
          createdAt: '2026-08-28',
          name: 'API_URL',
          updatedAt: '2026-08-28',
          value: 'https://example.com',
        },
      ]),
    })
    const harness = createHarness({ source })
    let searchPromise!: Promise<void>
    act(() => {
      searchPromise = harness.getModel().search('cheng/current')
    })

    await waitFor(() => expect(secretSignal).toBeDefined())
    await act(() => harness.getModel().search(null))
    expect(secretSignal?.aborted).toBe(true)
    pendingSecrets.resolve([])
    await act(() => searchPromise)
    expect(harness.getModel().state.globalSearch.results).toEqual([])
    expect(harness.getModel().state.globalSearch.isLoading).toBe(false)
  })

  it('lets a click share the load that pointing at the control started', async () => {
    const environments = createDeferred<GhEnvironmentSummary[]>()
    const source = createSource({
      getRepositoryEnvironments: vi.fn(() => environments.promise),
      getVariablesByEnvironment: vi.fn(listProductionVariables),
    })
    const harness = createHarness({ source })
    const target = {
      environment: '',
      repository: 'cheng/current',
      scope: 'environment-variables' as const,
    }

    act(() => {
      void harness.getModel().show(target, { mode: 'prefetch' })
    })
    await act(() => harness.getModel().show(target))
    expect(harness.getModel().state.activity.isRefreshingEnvironments).toBe(
      true,
    )

    await act(async () => {
      environments.resolve([
        createEnvironment('preview', null),
        createEnvironment('production', null),
      ])
      await environments.promise
    })

    // The first environment with entries is chosen, and its entries are reused.
    await waitFor(() =>
      expect(harness.getModel().state.entries[0]?.name).toBe('ONLY'),
    )
    expect(harness.getSearch().environment).toBe('production')
    expect(source.getRepositoryEnvironments).toHaveBeenCalledTimes(1)
    expect(source.getVariablesByEnvironment).toHaveBeenCalledTimes(1)
    expect(source.getEnvironmentVariables).not.toHaveBeenCalled()
  })

  it('loads normally when the shared load fails', async () => {
    const failedLoad = createDeferred<GhEnvironmentSummary[]>()
    const source = createSource({
      getRepositoryEnvironments: vi
        .fn()
        .mockReturnValueOnce(failedLoad.promise)
        .mockResolvedValue([createEnvironment('production', null)]),
    })
    const harness = createHarness({ source })
    const target = {
      environment: '',
      repository: 'cheng/current',
      scope: 'environment-variables' as const,
    }

    act(() => {
      void harness.getModel().show(target, { mode: 'prefetch' })
    })
    await act(() => harness.getModel().show(target))
    await act(async () => {
      failedLoad.reject(new Error('offline'))
      await failedLoad.promise.catch(() => {})
    })

    await waitFor(() =>
      expect(harness.getModel().state.target.environment).toBe('production'),
    )
    expect(source.getRepositoryEnvironments).toHaveBeenCalledTimes(2)
  })

  it('counts the other environments after the requested one is shown', async () => {
    const counts =
      createDeferred<
        Awaited<ReturnType<VariablesReadSource['getVariablesByEnvironment']>>
      >()
    const source = createSource({
      getEnvironmentVariables: vi
        .fn()
        .mockResolvedValue([createVariable('SHOWN')]),
      getRepositoryEnvironments: vi
        .fn()
        .mockResolvedValue(
          ['preview', 'production', 'staging'].map((name) =>
            createEnvironment(name, null),
          ),
        ),
      getVariablesByEnvironment: vi.fn(() => counts.promise),
    })
    const harness = createHarness({
      initialSearch: {
        environment: 'preview',
        scope: 'environment-variables',
      },
      source,
    })
    const getCounts = () =>
      harness
        .getModel()
        .state.environments.map(({ variableCount }) => variableCount)

    await waitFor(() =>
      expect(harness.getModel().state.entries[0]?.name).toBe('SHOWN'),
    )
    expect(getCounts()).toEqual([1, null, null])
    expect(source.getVariablesByEnvironment).toHaveBeenCalledTimes(1)
    expect(source.getVariablesByEnvironment).toHaveBeenCalledWith({
      data: {
        environmentNames: ['production', 'staging'],
        repository: 'cheng/current',
      },
      signal: expect.any(AbortSignal),
    })

    await act(async () => {
      counts.resolve([
        { environmentName: 'production', variables: [] },
        {
          environmentName: 'staging',
          variables: [createVariable('A'), createVariable('B')],
        },
      ])
      await counts.promise
    })
    expect(getCounts()).toEqual([1, 0, 2])
    expect(source.getVariablesByEnvironment).toHaveBeenCalledTimes(1)
  })

  it('searches every environment with one request per kind of entry', async () => {
    const source = createSource({
      getRepositoryEnvironments: vi
        .fn()
        .mockResolvedValue(
          ['preview', 'production'].map((name) =>
            createEnvironment(name, null),
          ),
        ),
      getVariablesByEnvironment: vi.fn(listProductionVariables),
    })
    const harness = createHarness({ source })

    await act(() => harness.getModel().search('cheng/current'))

    expect(
      harness
        .getModel()
        .state.globalSearch.results.map(({ environmentName, name }) => [
          environmentName,
          name,
        ]),
    ).toEqual(
      expect.arrayContaining([
        [undefined, 'CURRENT'],
        ['production', 'ONLY'],
      ]),
    )
    expect(source.getRepositoryEnvironments).toHaveBeenCalledTimes(1)
    expect(source.getVariablesByEnvironment).toHaveBeenCalledTimes(1)
    expect(source.getSecretsByEnvironment).toHaveBeenCalledTimes(1)
    expect(source.getEnvironmentVariables).not.toHaveBeenCalled()
    expect(source.getEnvironmentSecrets).not.toHaveBeenCalled()
  })
})
