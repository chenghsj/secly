import { createContext, useContext, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import {
  createManagedRequestController,
  useManagedRequestSlots,
} from '#/hooks/use-managed-request-slots'
import type {
  SettingsScope,
  VariablesSearch,
} from '#/lib/variables-route-search'
import { mergeVariablesSearchUpdate } from '#/lib/variables-route-search'
import type {
  GlobalSearchLoadResult,
  SettingsEntry,
  VariablesLoaderData,
  VariablesMessages,
} from '#/features/variables/domain/variables-types'
import type {
  GhActionsSecret,
  GhActionsVariable,
  GhEnvironmentSecrets,
  GhEnvironmentSummary,
  GhEnvironmentVariables,
} from '#/server/gh-actions-settings.server'
import type {
  GhRepositorySummary,
  GhRepositoryVariable,
} from '#/server/gh-repository-variables.server'
import {
  getVariablesPagePrefetchCache,
  readVariablesPageDataSnapshot,
  writeVariablesPageDataSnapshot,
} from '#/features/variables/state/variables-session-cache'
import type { VariablesStore } from '#/features/variables/state/variables-store'
import {
  VariablesStoreProvider,
  createVariablesStoreInitialState,
} from '#/features/variables/state/variables-store'
import { useVariablesRouteStore } from '#/features/variables/state/use-variables-route-store'
import {
  applyEnvironmentViewChange,
  applyRepositoryViewChange,
  applyScopeViewChange,
} from '#/features/variables/domain/variables-view-switch'
import {
  createGlobalSearchResults,
  formatMessage,
  getEnvironmentEntryCount,
  getScopeConfig,
  getVariablesPageDataSnapshotKey,
  isEnvironmentScope,
  resolvePreferredEnvironmentName,
  shouldPreserveSelectedEnvironmentOnScopeSwitch,
} from '#/features/variables/models/variables-helpers'
import {
  getCurrentEntriesForScope,
  hasLoadedEntriesForScope,
  resolveSelectedEnvironment,
  resolveSelectedRepository,
} from '#/features/variables/models/variables-page-derivations'
import {
  loadEntriesByEnvironment,
  withEntryCounts,
} from './environment-entries'

export type VariablesReadBootstrap = VariablesLoaderData

export type VariablesReadSource = {
  getEnvironmentSecrets: (options: {
    data: { environmentName: string; repository: string }
    signal?: AbortSignal
  }) => Promise<GhActionsSecret[]>
  getEnvironmentVariables: (options: {
    data: { environmentName: string; repository: string }
    signal?: AbortSignal
  }) => Promise<GhActionsVariable[]>
  getManageableRepositories: () => Promise<GhRepositorySummary[]>
  getRepositoryEnvironments: (options: {
    data: { repository: string }
    signal?: AbortSignal
  }) => Promise<GhEnvironmentSummary[]>
  getRepositorySecrets: (options: {
    data: { repository: string }
    signal?: AbortSignal
  }) => Promise<GhActionsSecret[]>
  getRepositoryVariables: (options: {
    data: { repository: string }
    signal?: AbortSignal
  }) => Promise<GhRepositoryVariable[]>
  getSecretsByEnvironment: (options: {
    data: { environmentNames: string[]; repository: string }
    signal?: AbortSignal
  }) => Promise<GhEnvironmentSecrets[]>
  getVariablesByEnvironment: (options: {
    data: { environmentNames: string[]; repository: string }
    signal?: AbortSignal
  }) => Promise<GhEnvironmentVariables[]>
}

const managedRequestKinds = [
  'global-search',
  'repository-variables',
  'repository-secrets',
  'environments',
  'environment-variables',
  'environment-secrets',
  'environment-counts',
] as const

type ManagedRequestKind = (typeof managedRequestKinds)[number]

const entryRequestKinds: readonly ManagedRequestKind[] = [
  'repository-variables',
  'repository-secrets',
  'environment-variables',
  'environment-secrets',
]

const environmentRequestKinds: readonly ManagedRequestKind[] = ['environments']

const prefetchRequestKinds = [
  'repository-variables',
  'repository-secrets',
  'environments',
  'environment-variables',
  'environment-secrets',
] as const

type UpdateVariablesSearch = (
  nextValues: Partial<VariablesSearch>,
  options?: {
    replace?: boolean
  },
) => Promise<void>

type NavigateVariablesSearch = (options: {
  replace?: boolean
  resetScroll?: boolean
  search: (previous: VariablesSearch) => VariablesSearch
}) => Promise<void>

type VariablesReadRuntimeContext = {
  activeScope: SettingsScope
  allowSnapshotRestore: boolean
  authIdentity: string
  searchEnvironment: string | undefined
  selectedEnvironment: string
  selectedRepository: string
  statusAuthenticated: boolean
  trimmedGlobalSearchQuery: string
  variablesMessages: VariablesMessages
  source: VariablesReadSource
}

type VariablesReadRuntimeNavigation = {
  navigate: NavigateVariablesSearch
  updateVariablesSearch: UpdateVariablesSearch
}

type VariablesReadRuntimeParams = {
  context: VariablesReadRuntimeContext
  navigation: VariablesReadRuntimeNavigation
}

export function useVariablesReadModelImplementation({
  context: {
    activeScope,
    allowSnapshotRestore,
    authIdentity,
    searchEnvironment,
    selectedEnvironment,
    selectedRepository,
    statusAuthenticated,
    trimmedGlobalSearchQuery,
    variablesMessages,
    source,
  },
  navigation: { navigate, updateVariablesSearch },
}: VariablesReadRuntimeParams) {
  const {
    editorActions: {
      closeEntryEditorImmediately,
      closeEnvironmentCreateImmediately,
    },
    resetRepositoryScopedData,
    resourceActions: {
      setEnvironmentSecrets,
      setEnvironmentSecretsKey,
      setEnvironmentVariables,
      setEnvironmentVariablesKey,
      setEnvironments,
      setEnvironmentsRepository,
      setRepositories,
      setRepositorySecrets,
      setRepositorySecretsRepository,
      setRepositoryVariables,
      setRepositoryVariablesRepository,
    },
    resourceState: {
      environmentSecrets,
      environmentSecretsKey,
      environmentVariables,
      environmentVariablesKey,
      environments,
      environmentsRepository,
      repositorySecrets,
      repositorySecretsRepository,
      repositoryVariables,
      repositoryVariablesRepository,
    },
    uiActions: {
      clearEnvironmentEditing,
      clearGlobalSearchData,
      clearTableEditing,
      setEnvironmentSelectionError,
      setGlobalSearchError,
      setGlobalSearchRepository,
      setGlobalSearchResults,
      setIsGlobalSearchLoading,
      setIsRefreshingEntries,
      setIsRefreshingEnvironments,
      setIsRefreshingRepositories,
      setRepositoryError,
    },
    uiState: { globalSearchRepository },
  } = useVariablesRouteStore()
  const selectedRepositoryRef = useRef(selectedRepository)
  const selectedEnvironmentRef = useRef(selectedEnvironment)
  const pageRefreshInFlightRef = useRef(false)
  const prefetchedCacheRef = useRef<ReturnType<
    typeof getVariablesPagePrefetchCache
  > | null>(null)

  if (prefetchedCacheRef.current === null) {
    prefetchedCacheRef.current = getVariablesPagePrefetchCache({
      allowSnapshotRestore,
      authIdentity,
    })
  }

  const prefetchRequestsRef = useRef(
    createManagedRequestController(prefetchRequestKinds),
  )
  const prefetchedRepositoryVariablesRef = useRef(
    prefetchedCacheRef.current.repositoryVariablesByRepository,
  )
  const prefetchedRepositorySecretsRef = useRef(
    prefetchedCacheRef.current.repositorySecretsByRepository,
  )
  const prefetchedEnvironmentsRef = useRef(
    prefetchedCacheRef.current.environmentsByRepository,
  )
  const prefetchedEnvironmentVariablesRef = useRef(
    prefetchedCacheRef.current.environmentVariablesByKey,
  )
  const prefetchedEnvironmentSecretsRef = useRef(
    prefetchedCacheRef.current.environmentSecretsByKey,
  )
  const {
    abortManagedRequest,
    abortManagedRequests,
    hasActiveManagedRequest,
    runManagedRequest,
  } = useManagedRequestSlots(managedRequestKinds)

  useEffect(() => {
    selectedRepositoryRef.current = selectedRepository
    selectedEnvironmentRef.current = selectedEnvironment
  }, [selectedEnvironment, selectedRepository])

  useEffect(() => {
    if (repositoryVariablesRepository) {
      prefetchedRepositoryVariablesRef.current.set(
        repositoryVariablesRepository,
        repositoryVariables,
      )
    }
  }, [repositoryVariables, repositoryVariablesRepository])

  useEffect(() => {
    if (repositorySecretsRepository) {
      prefetchedRepositorySecretsRef.current.set(
        repositorySecretsRepository,
        repositorySecrets,
      )
    }
  }, [repositorySecrets, repositorySecretsRepository])

  useEffect(() => {
    if (environmentsRepository) {
      prefetchedEnvironmentsRef.current.set(
        environmentsRepository,
        environments,
      )
    }
  }, [environments, environmentsRepository])

  useEffect(() => {
    if (environmentVariablesKey) {
      prefetchedEnvironmentVariablesRef.current.set(
        environmentVariablesKey,
        environmentVariables,
      )
    }
  }, [environmentVariables, environmentVariablesKey])

  useEffect(() => {
    if (environmentSecretsKey) {
      prefetchedEnvironmentSecretsRef.current.set(
        environmentSecretsKey,
        environmentSecrets,
      )
    }
  }, [environmentSecrets, environmentSecretsKey])

  function syncEntryRefreshingState() {
    setIsRefreshingEntries(hasActiveManagedRequest(entryRequestKinds))
  }

  function syncEnvironmentRefreshingState() {
    setIsRefreshingEnvironments(
      hasActiveManagedRequest(environmentRequestKinds),
    )
  }

  function resetGlobalSearchData() {
    abortManagedRequest('global-search')
    clearGlobalSearchData()
  }

  function resolveStableEnvironmentName(
    repository: string,
    nextEnvironments: VariablesStore['environments'],
    preferredEnvironmentName = selectedEnvironment,
    scope = activeScope,
  ) {
    const latestSelectedEnvironment = selectedEnvironmentRef.current

    if (
      selectedRepositoryRef.current === repository &&
      latestSelectedEnvironment &&
      nextEnvironments.some(
        (environment) => environment.name === latestSelectedEnvironment,
      )
    ) {
      return latestSelectedEnvironment
    }

    return (
      resolvePreferredEnvironmentName({
        activeScope: scope,
        environments: nextEnvironments,
        requestedEnvironment: preferredEnvironmentName,
      }) ||
      (nextEnvironments[0]?.name ?? '')
    )
  }

  function applyLoadedEnvironmentsToStore(
    repository: string,
    nextEnvironments: VariablesStore['environments'],
    preferredEnvironmentName = selectedEnvironment,
    { syncSearch = true }: { syncSearch?: boolean } = {},
  ) {
    const stableSelectedEnvironment = resolveStableEnvironmentName(
      repository,
      nextEnvironments,
      preferredEnvironmentName,
    )

    setEnvironments((current) => {
      const previous = current.find(
        (environment) => environment.name === stableSelectedEnvironment,
      )

      // Keep the selected environment's label steady until its entries reload.
      return nextEnvironments.map((environment) =>
        previous && environment.name === previous.name
          ? {
              ...environment,
              secretCount: environment.secretCount ?? previous.secretCount,
              variableCount:
                environment.variableCount ?? previous.variableCount,
            }
          : environment,
      )
    })
    setEnvironmentsRepository(repository)
    setEnvironmentSelectionError(null)

    if (
      syncSearch &&
      selectedRepositoryRef.current === repository &&
      stableSelectedEnvironment !== selectedEnvironmentRef.current
    ) {
      void updateVariablesSearch(
        {
          environment: stableSelectedEnvironment || undefined,
        },
        {
          replace: true,
        },
      )
    }

    if (!stableSelectedEnvironment) {
      setEnvironmentVariables([])
      setEnvironmentVariablesKey('')
      setEnvironmentSecrets([])
      setEnvironmentSecretsKey('')
    }

    return stableSelectedEnvironment
  }

  function abortAllManagedRequests() {
    abortManagedRequests()
    setIsRefreshingEntries(false)
    setIsRefreshingEnvironments(false)
    setIsGlobalSearchLoading(false)
  }

  function showLoadError(subject: string, error: unknown) {
    toast.error(
      formatMessage(variablesMessages.errors.loadFailed, { subject }),
      {
        description:
          error instanceof Error
            ? error.message
            : formatMessage(variablesMessages.errors.loadFailed, { subject }),
      },
    )
  }

  async function loadCachedResource<T>({
    cache,
    cacheKey,
    commit,
    execute,
    forceRefresh = false,
    kind,
    onError,
    onFinish,
    onStart,
    prefetchOnly = false,
  }: {
    cache: {
      get: (key: string) => T | undefined
      set: (key: string, value: T) => void
    }
    cacheKey: string
    commit: (value: T) => void
    execute: (signal: AbortSignal) => Promise<T>
    forceRefresh?: boolean
    kind: (typeof prefetchRequestKinds)[number]
    onError: (error: unknown) => void
    onFinish: () => void
    onStart: () => void
    prefetchOnly?: boolean
  }) {
    const cached = cache.get(cacheKey)

    if (cached !== undefined && !forceRefresh) {
      if (!prefetchOnly) {
        commit(cached)
      }
      return cached
    }

    const runRequest = prefetchOnly
      ? prefetchRequestsRef.current.runManagedRequest
      : runManagedRequest
    const runningPrefetch =
      prefetchOnly || forceRefresh
        ? null
        : prefetchRequestsRef.current.getActiveManagedRequest<T>(kind, cacheKey)

    return runRequest({
      // Pointing at a control already started this load, so wait for that one
      // instead of asking GitHub twice. It resolves to nothing if it failed.
      execute: runningPrefetch
        ? async (signal) => {
            const prefetched = await runningPrefetch

            if (prefetched !== undefined) {
              return prefetched
            }

            signal.throwIfAborted()
            return execute(signal)
          }
        : execute,
      kind,
      onError: prefetchOnly ? undefined : onError,
      onFinish: prefetchOnly ? undefined : onFinish,
      onStart: prefetchOnly ? undefined : onStart,
      onSuccess: (value) => {
        cache.set(cacheKey, value)
        if (!prefetchOnly) {
          commit(value)
        }
      },
      requestKey: cacheKey,
    })
  }

  async function loadRepositoryVariablesForRepository(
    repository: string,
    {
      forceRefresh = false,
      prefetchOnly = false,
    }: { forceRefresh?: boolean; prefetchOnly?: boolean } = {},
  ) {
    if (!repository) {
      if (!prefetchOnly) {
        abortManagedRequest('repository-variables')
        syncEntryRefreshingState()
        setRepositoryVariables([])
        setRepositoryVariablesRepository('')
      }
      return
    }

    await loadCachedResource({
      cache: prefetchedRepositoryVariablesRef.current,
      cacheKey: repository,
      commit: (nextVariables) => {
        setRepositoryVariables(nextVariables)
        setRepositoryVariablesRepository(repository)
      },
      execute: (signal) =>
        source.getRepositoryVariables({
          data: { repository },
          signal,
        }),
      forceRefresh,
      kind: 'repository-variables',
      onError: (error) => {
        showLoadError(
          getScopeConfig(variablesMessages, 'repository-variables').loadLabel,
          error,
        )
      },
      onFinish: syncEntryRefreshingState,
      onStart: () => setIsRefreshingEntries(true),
      prefetchOnly,
    })
  }

  async function loadRepositorySecretsForRepository(
    repository: string,
    {
      forceRefresh = false,
      prefetchOnly = false,
    }: { forceRefresh?: boolean; prefetchOnly?: boolean } = {},
  ) {
    if (!repository) {
      if (!prefetchOnly) {
        abortManagedRequest('repository-secrets')
        syncEntryRefreshingState()
        setRepositorySecrets([])
        setRepositorySecretsRepository('')
      }
      return
    }

    await loadCachedResource({
      cache: prefetchedRepositorySecretsRef.current,
      cacheKey: repository,
      commit: (nextSecrets) => {
        setRepositorySecrets(nextSecrets)
        setRepositorySecretsRepository(repository)
      },
      execute: (signal) =>
        source.getRepositorySecrets({
          data: { repository },
          signal,
        }),
      forceRefresh,
      kind: 'repository-secrets',
      onError: (error) => {
        showLoadError(
          getScopeConfig(variablesMessages, 'repository-secrets').loadLabel,
          error,
        )
      },
      onFinish: syncEntryRefreshingState,
      onStart: () => setIsRefreshingEntries(true),
      prefetchOnly,
    })
  }

  async function loadEnvironmentsForRepository(
    repository: string,
    preferredEnvironmentName = selectedEnvironment,
    {
      forceRefresh = false,
      prefetchOnly = false,
      scope = activeScope,
      syncSearch = true,
    }: {
      forceRefresh?: boolean
      prefetchOnly?: boolean
      scope?: SettingsScope
      syncSearch?: boolean
    } = {},
  ) {
    if (!repository) {
      if (!prefetchOnly) {
        abortManagedRequest('environments')
        syncEnvironmentRefreshingState()
        setEnvironments([])
        setEnvironmentsRepository('')
      }
      return ''
    }

    let resolvedEnvironmentName = ''
    const nextEnvironments = await loadCachedResource({
      cache: prefetchedEnvironmentsRef.current,
      cacheKey: repository,
      commit: (value) => {
        resolvedEnvironmentName = applyLoadedEnvironmentsToStore(
          repository,
          value,
          preferredEnvironmentName,
          { syncSearch },
        )
      },
      execute: async (signal) => {
        const loadedEnvironments = await source.getRepositoryEnvironments({
          data: { repository },
          signal,
        })

        return loadedEnvironments.some(
          (environment) => environment.name === preferredEnvironmentName,
        )
          ? loadedEnvironments
          : countEntriesToChooseEnvironment(
              repository,
              loadedEnvironments,
              scope,
              signal,
            )
      },
      forceRefresh,
      kind: 'environments',
      onError: (error) => {
        showLoadError(variablesMessages.environmentLabel, error)
      },
      onFinish: syncEnvironmentRefreshingState,
      onStart: () => setIsRefreshingEnvironments(true),
      prefetchOnly,
    })

    if (prefetchOnly && nextEnvironments) {
      return resolveStableEnvironmentName(
        repository,
        nextEnvironments,
        preferredEnvironmentName,
        scope,
      )
    }

    return resolvedEnvironmentName
  }

  // With no environment to show yet, the first one that has entries is chosen,
  // which means listing them all. The chosen list is kept for the next step.
  async function countEntriesToChooseEnvironment(
    repository: string,
    uncountedEnvironments: GhEnvironmentSummary[],
    scope: SettingsScope,
    signal: AbortSignal,
  ) {
    const entries = await loadEntriesByEnvironment(source, {
      environmentNames: uncountedEnvironments.map(({ name }) => name),
      repository,
      scope,
      signal,
    })
    const countedEnvironments = withEntryCounts(uncountedEnvironments, entries)
    const chosenEnvironment = resolveStableEnvironmentName(
      repository,
      countedEnvironments,
      '',
      scope,
    )
    const chosenKey = `${repository}:${chosenEnvironment}`

    entries.variables
      .filter(({ environmentName }) => environmentName === chosenEnvironment)
      .forEach(({ variables }) => {
        prefetchedEnvironmentVariablesRef.current.set(chosenKey, variables)
      })
    entries.secrets
      .filter(({ environmentName }) => environmentName === chosenEnvironment)
      .forEach(({ secrets }) => {
        prefetchedEnvironmentSecretsRef.current.set(chosenKey, secrets)
      })

    return countedEnvironments
  }

  // Counts only order and label the environment menu, so they load after the
  // page is usable and a failure just leaves an environment unlabelled.
  async function loadMissingEnvironmentCounts(
    repository: string,
    environmentNames: string[],
  ) {
    await runManagedRequest({
      execute: (signal) =>
        loadEntriesByEnvironment(source, {
          environmentNames,
          repository,
          scope: activeScope,
          signal,
        }),
      kind: 'environment-counts',
      onSuccess: (entries) => {
        setEnvironments((current) => withEntryCounts(current, entries))
      },
      requestKey: `${repository}:${activeScope}`,
    })
  }

  async function loadEnvironmentVariablesForSelection(
    repository: string,
    nextEnvironmentName: string,
    {
      forceRefresh = false,
      prefetchOnly = false,
    }: { forceRefresh?: boolean; prefetchOnly?: boolean } = {},
  ) {
    if (!repository || !nextEnvironmentName) {
      if (!prefetchOnly) {
        abortManagedRequest('environment-variables')
        syncEntryRefreshingState()
        setEnvironmentVariables([])
        setEnvironmentVariablesKey('')
      }
      return
    }

    const environmentKey = `${repository}:${nextEnvironmentName}`
    await loadCachedResource({
      cache: prefetchedEnvironmentVariablesRef.current,
      cacheKey: environmentKey,
      commit: (nextVariables) => {
        setEnvironmentVariables(nextVariables)
        setEnvironmentVariablesKey(environmentKey)
        setEnvironments((current) =>
          withEntryCounts(current, {
            variables: [
              {
                environmentName: nextEnvironmentName,
                variables: nextVariables,
              },
            ],
          }),
        )
      },
      execute: (signal) =>
        source.getEnvironmentVariables({
          data: {
            environmentName: nextEnvironmentName,
            repository,
          },
          signal,
        }),
      forceRefresh,
      kind: 'environment-variables',
      onError: (error) => {
        showLoadError(
          getScopeConfig(variablesMessages, 'environment-variables').loadLabel,
          error,
        )
      },
      onFinish: syncEntryRefreshingState,
      onStart: () => setIsRefreshingEntries(true),
      prefetchOnly,
    })
  }

  async function loadEnvironmentSecretsForSelection(
    repository: string,
    nextEnvironmentName: string,
    {
      forceRefresh = false,
      prefetchOnly = false,
    }: { forceRefresh?: boolean; prefetchOnly?: boolean } = {},
  ) {
    if (!repository || !nextEnvironmentName) {
      if (!prefetchOnly) {
        abortManagedRequest('environment-secrets')
        syncEntryRefreshingState()
        setEnvironmentSecrets([])
        setEnvironmentSecretsKey('')
      }
      return
    }

    const environmentKey = `${repository}:${nextEnvironmentName}`
    await loadCachedResource({
      cache: prefetchedEnvironmentSecretsRef.current,
      cacheKey: environmentKey,
      commit: (nextSecrets) => {
        setEnvironmentSecrets(nextSecrets)
        setEnvironmentSecretsKey(environmentKey)
        setEnvironments((current) =>
          withEntryCounts(current, {
            secrets: [
              { environmentName: nextEnvironmentName, secrets: nextSecrets },
            ],
          }),
        )
      },
      execute: (signal) =>
        source.getEnvironmentSecrets({
          data: {
            environmentName: nextEnvironmentName,
            repository,
          },
          signal,
        }),
      forceRefresh,
      kind: 'environment-secrets',
      onError: (error) => {
        showLoadError(
          getScopeConfig(variablesMessages, 'environment-secrets').loadLabel,
          error,
        )
      },
      onFinish: syncEntryRefreshingState,
      onStart: () => setIsRefreshingEntries(true),
      prefetchOnly,
    })
  }

  async function prefetchTarget(target: VariablesViewTarget) {
    const targetEnvironment =
      'environment' in target ? (target.environment ?? '') : ''

    if (
      !statusAuthenticated ||
      !target.repository ||
      (target.repository === selectedRepository &&
        target.scope === activeScope &&
        (!isEnvironmentScope(target.scope) ||
          targetEnvironment === selectedEnvironment))
    ) {
      return
    }

    if (target.scope === 'repository-variables') {
      await loadRepositoryVariablesForRepository(target.repository, {
        prefetchOnly: true,
      })
      return
    }

    if (target.scope === 'repository-secrets') {
      await loadRepositorySecretsForRepository(target.repository, {
        prefetchOnly: true,
      })
      return
    }

    const prefetchedEnvironmentName = await loadEnvironmentsForRepository(
      target.repository,
      targetEnvironment,
      {
        prefetchOnly: true,
        scope: target.scope,
        syncSearch: false,
      },
    )

    if (!prefetchedEnvironmentName) {
      return
    }

    if (target.scope === 'environment-variables') {
      await loadEnvironmentVariablesForSelection(
        target.repository,
        prefetchedEnvironmentName,
        {
          prefetchOnly: true,
        },
      )
      return
    }

    await loadEnvironmentSecretsForSelection(
      target.repository,
      prefetchedEnvironmentName,
      {
        prefetchOnly: true,
      },
    )
  }

  async function activateCreatedEnvironment({
    environment,
    repository,
    scope,
  }: {
    environment: string
    repository: string
    scope: SettingsScope
  }) {
    await updateVariablesSearch({ environment }, { replace: true })

    if (scope === 'environment-variables') {
      await loadEnvironmentVariablesForSelection(repository, environment)
      return
    }

    await loadEnvironmentSecretsForSelection(repository, environment)
  }

  async function activateEnvironmentAfterDelete({
    environments: nextEnvironments,
    repository,
    scope,
  }: {
    environments: GhEnvironmentSummary[]
    repository: string
    scope: SettingsScope
  }) {
    setEnvironmentVariables([])
    setEnvironmentVariablesKey('')
    setEnvironmentSecrets([])
    setEnvironmentSecretsKey('')

    const nextEnvironment = applyLoadedEnvironmentsToStore(
      repository,
      nextEnvironments,
      '',
      { syncSearch: false },
    )

    await updateVariablesSearch(
      { environment: nextEnvironment || undefined },
      { replace: true },
    )

    if (!nextEnvironment) {
      return
    }

    if (scope === 'environment-variables') {
      await loadEnvironmentVariablesForSelection(repository, nextEnvironment)
      return
    }

    await loadEnvironmentSecretsForSelection(repository, nextEnvironment)
  }

  async function refreshCurrentEntriesForSelection(
    repository: string,
    targetEnvironmentName: string,
    {
      forceRefresh = false,
      scope = activeScope,
      showSelectionError = true,
    }: {
      forceRefresh?: boolean
      scope?: SettingsScope
      showSelectionError?: boolean
    } = {},
  ) {
    if (!repository) {
      return
    }

    if (scope === 'repository-variables') {
      await loadRepositoryVariablesForRepository(repository, { forceRefresh })
      return
    }

    if (scope === 'repository-secrets') {
      await loadRepositorySecretsForRepository(repository, { forceRefresh })
      return
    }

    if (!targetEnvironmentName) {
      if (showSelectionError) {
        setEnvironmentSelectionError(
          variablesMessages.validation.selectEnvironmentBeforeLoading,
        )
      }
      return
    }

    if (scope === 'environment-variables') {
      await loadEnvironmentVariablesForSelection(
        repository,
        targetEnvironmentName,
        { forceRefresh },
      )
      return
    }

    await loadEnvironmentSecretsForSelection(
      repository,
      targetEnvironmentName,
      {
        forceRefresh,
      },
    )
  }

  async function refreshCurrentEntries({
    forceRefresh = false,
  }: {
    forceRefresh?: boolean
  } = {}) {
    await refreshCurrentEntriesForSelection(
      selectedRepository,
      selectedEnvironment,
      { forceRefresh },
    )
  }

  async function refreshPageData({
    forceRefresh = false,
  }: {
    forceRefresh?: boolean
  } = {}) {
    if (pageRefreshInFlightRef.current) {
      return
    }

    pageRefreshInFlightRef.current = true
    setIsRefreshingRepositories(true)

    try {
      const nextRepositories = await source.getManageableRepositories()
      const nextRepository = nextRepositories.some(
        (repository) => repository.nameWithOwner === selectedRepository,
      )
        ? selectedRepository
        : (nextRepositories[0]?.nameWithOwner ?? '')

      setRepositories(nextRepositories)

      if (nextRepository !== selectedRepository) {
        await applyRepositoryChange(nextRepository)
      }

      const preferredEnvironmentName =
        nextRepository === selectedRepository ? selectedEnvironment : ''
      let nextEnvironmentName = preferredEnvironmentName

      if (isEnvironmentScope(activeScope) && nextRepository) {
        nextEnvironmentName = await loadEnvironmentsForRepository(
          nextRepository,
          preferredEnvironmentName,
          { forceRefresh, syncSearch: nextRepository === selectedRepository },
        )

        if (
          nextRepository !== selectedRepository &&
          nextEnvironmentName !== preferredEnvironmentName
        ) {
          await updateVariablesSearch(
            { environment: nextEnvironmentName || undefined },
            { replace: true },
          )
        }
      }

      await refreshCurrentEntriesForSelection(
        nextRepository,
        nextEnvironmentName,
        {
          forceRefresh,
          scope: activeScope,
          showSelectionError: false,
        },
      )
    } catch (error) {
      toast.error(variablesMessages.errors.refreshRepositoriesFailed, {
        description:
          error instanceof Error
            ? error.message
            : variablesMessages.errors.refreshRepositoriesFailed,
      })
    } finally {
      setIsRefreshingRepositories(false)
      pageRefreshInFlightRef.current = false
    }
  }

  async function loadGlobalSearchForRepository(repository: string) {
    if (!repository) {
      resetGlobalSearchData()
      return
    }

    await runManagedRequest({
      execute: async (signal) => {
        const repositoryVariablesPromise = hasLoadedEntriesForScope({
          activeScope: 'repository-variables',
          environmentSecretsKey,
          environmentVariablesKey,
          repositorySecretsRepository,
          repositoryVariablesRepository,
          selectedEnvironment: '',
          selectedRepository: repository,
        })
          ? Promise.resolve(repositoryVariables)
          : source.getRepositoryVariables({ data: { repository }, signal })
        const repositorySecretsPromise = hasLoadedEntriesForScope({
          activeScope: 'repository-secrets',
          environmentSecretsKey,
          environmentVariablesKey,
          repositorySecretsRepository,
          repositoryVariablesRepository,
          selectedEnvironment: '',
          selectedRepository: repository,
        })
          ? Promise.resolve(repositorySecrets)
          : source.getRepositorySecrets({ data: { repository }, signal })
        const environmentsPromise =
          environmentsRepository === repository
            ? Promise.resolve(environments)
            : source.getRepositoryEnvironments({ data: { repository }, signal })

        const [
          nextRepositoryVariables,
          nextRepositorySecrets,
          nextEnvironments,
        ] = await Promise.all([
          repositoryVariablesPromise,
          repositorySecretsPromise,
          environmentsPromise,
        ])

        const environmentNames = nextEnvironments.map(({ name }) => name)
        const [{ variables }, { secrets }] = await Promise.all([
          loadEntriesByEnvironment(source, {
            environmentNames,
            repository,
            scope: 'environment-variables',
            signal,
          }),
          loadEntriesByEnvironment(source, {
            environmentNames,
            repository,
            scope: 'environment-secrets',
            signal,
          }),
        ])
        const countedEnvironments = withEntryCounts(nextEnvironments, {
          secrets,
          variables,
        })
        const environmentEntries = countedEnvironments.map((environment) => ({
          environment,
          secrets:
            secrets.find(
              ({ environmentName }) => environmentName === environment.name,
            )?.secrets ?? [],
          variables:
            variables.find(
              ({ environmentName }) => environmentName === environment.name,
            )?.variables ?? [],
        }))

        return {
          environmentEntries,
          environments: countedEnvironments,
          repository,
          repositorySecrets: nextRepositorySecrets,
          repositoryVariables: nextRepositoryVariables,
          results: createGlobalSearchResults({
            environmentEntries,
            repository,
            repositorySecrets: nextRepositorySecrets,
            repositoryVariables: nextRepositoryVariables,
          }),
        } satisfies GlobalSearchLoadResult
      },
      kind: 'global-search',
      onError: (error) => {
        setGlobalSearchError(
          error instanceof Error
            ? error.message
            : variablesMessages.errors.refreshRepositoriesFailed,
        )
      },
      onFinish: () => setIsGlobalSearchLoading(false),
      onStart: () => {
        setGlobalSearchError(null)
        setGlobalSearchRepository(repository)
        setGlobalSearchResults([])
        setIsGlobalSearchLoading(true)
      },
      onSuccess: (payload) => {
        setGlobalSearchError(null)
        setGlobalSearchRepository(payload.repository)
        setGlobalSearchResults(payload.results)
        setRepositoryVariables(payload.repositoryVariables)
        setRepositoryVariablesRepository(payload.repository)
        setRepositorySecrets(payload.repositorySecrets)
        setRepositorySecretsRepository(payload.repository)
        setEnvironments(payload.environments)
        setEnvironmentsRepository(payload.repository)

        const selectedEnvironmentEntries = payload.environmentEntries.find(
          ({ environment }) =>
            environment.name === selectedEnvironmentRef.current,
        )

        if (selectedEnvironmentEntries) {
          setEnvironmentVariables(selectedEnvironmentEntries.variables)
          setEnvironmentVariablesKey(
            `${payload.repository}:${selectedEnvironmentEntries.environment.name}`,
          )
          setEnvironmentSecrets(selectedEnvironmentEntries.secrets)
          setEnvironmentSecretsKey(
            `${payload.repository}:${selectedEnvironmentEntries.environment.name}`,
          )
        }
      },
      requestKey: `${authIdentity}:${repository}`,
    })
  }

  async function applyRepositoryChange(nextRepository: string) {
    await applyRepositoryViewChange(
      {
        clearEnvironmentEditing,
        clearTableEditing,
        closeEntryEditorImmediately,
        closeEnvironmentCreateImmediately,
        resetRepositoryScopedData,
        setEnvironmentSelectionError,
        setRepositoryError,
      },
      {
        abortAllManagedRequests,
        selectedRepository,
        updateVariablesSearch,
      },
      nextRepository,
    )
  }

  async function applyScopeChange(nextScope: SettingsScope) {
    const preserveEnvironmentOnScopeSwitch =
      shouldPreserveSelectedEnvironmentOnScopeSwitch({
        nextScope,
        selectedEnvironment,
      })

    await applyScopeViewChange(
      {
        clearEnvironmentEditing,
        clearTableEditing,
        closeEntryEditorImmediately,
        closeEnvironmentCreateImmediately,
        setEnvironmentSelectionError,
        setRepositoryError,
      },
      {
        abortAllManagedRequests,
        activeScope,
        preserveEnvironmentOnScopeSwitch,
        updateVariablesSearch,
      },
      nextScope,
    )
  }

  async function applyEnvironmentChange(nextEnvironment: string) {
    await applyEnvironmentViewChange(
      {
        clearTableEditing,
        closeEntryEditorImmediately,
        setEnvironmentSelectionError,
      },
      {
        selectedEnvironment,
        updateVariablesSearch,
      },
      nextEnvironment,
    )
  }

  useEffect(() => {
    if (
      !statusAuthenticated ||
      !selectedRepository ||
      !trimmedGlobalSearchQuery
    ) {
      return
    }

    if (globalSearchRepository === selectedRepository) {
      return
    }

    void loadGlobalSearchForRepository(selectedRepository)
  }, [
    globalSearchRepository,
    selectedRepository,
    statusAuthenticated,
    trimmedGlobalSearchQuery,
  ])

  useEffect(() => {
    if (!statusAuthenticated || !selectedRepository) {
      return
    }

    if (activeScope === 'repository-variables') {
      if (repositoryVariablesRepository !== selectedRepository) {
        void loadRepositoryVariablesForRepository(selectedRepository)
      }
      return
    }

    if (activeScope === 'repository-secrets') {
      if (repositorySecretsRepository !== selectedRepository) {
        void loadRepositorySecretsForRepository(selectedRepository)
      }
      return
    }

    if (environmentsRepository !== selectedRepository) {
      // The selection stays empty until the list loads, so ask for the URL's.
      void loadEnvironmentsForRepository(
        selectedRepository,
        searchEnvironment ?? selectedEnvironment,
      )
      return
    }

    if ((searchEnvironment ?? '') !== selectedEnvironment) {
      void navigate({
        replace: true,
        resetScroll: false,
        search: (previous) => ({
          ...previous,
          environment: selectedEnvironment || undefined,
        }),
      })
      return
    }

    if (!selectedEnvironment) {
      return
    }

    const environmentKey = `${selectedRepository}:${selectedEnvironment}`

    if (activeScope === 'environment-variables') {
      if (environmentVariablesKey !== environmentKey) {
        void loadEnvironmentVariablesForSelection(
          selectedRepository,
          selectedEnvironment,
        )
      }
      return
    }

    if (environmentSecretsKey !== environmentKey) {
      void loadEnvironmentSecretsForSelection(
        selectedRepository,
        selectedEnvironment,
      )
    }
  }, [
    activeScope,
    environmentSecretsKey,
    environmentVariablesKey,
    environmentsRepository,
    navigate,
    repositorySecretsRepository,
    repositoryVariablesRepository,
    searchEnvironment,
    selectedEnvironment,
    selectedRepository,
    statusAuthenticated,
  ])

  useEffect(() => {
    if (
      !statusAuthenticated ||
      !isEnvironmentScope(activeScope) ||
      environmentsRepository !== selectedRepository
    ) {
      return
    }

    const loadedKey =
      activeScope === 'environment-variables'
        ? environmentVariablesKey
        : environmentSecretsKey
    // Loading the selected environment's own entries also counts them.
    const loadingEnvironment =
      loadedKey === `${selectedRepository}:${selectedEnvironment}`
        ? ''
        : selectedEnvironment
    const uncountedNames = environments
      .filter(
        (environment) =>
          environment.name !== loadingEnvironment &&
          getEnvironmentEntryCount(environment, activeScope) === null,
      )
      .map(({ name }) => name)

    if (uncountedNames.length > 0) {
      void loadMissingEnvironmentCounts(selectedRepository, uncountedNames)
    }
  }, [
    activeScope,
    environmentSecretsKey,
    environmentVariablesKey,
    environments,
    environmentsRepository,
    selectedEnvironment,
    selectedRepository,
    statusAuthenticated,
  ])

  return {
    activateCreatedEnvironment,
    activateEnvironmentAfterDelete,
    applyEnvironmentChange,
    applyRepositoryChange,
    applyScopeChange,
    loadGlobalSearchForRepository,
    prefetchTarget,
    refreshCurrentEntries,
    refreshPageData,
    resetGlobalSearchData,
  }
}

export type VariablesViewTarget =
  | {
      repository: string
      scope: 'repository-variables' | 'repository-secrets'
    }
  | {
      environment?: string
      repository: string
      scope: 'environment-variables' | 'environment-secrets'
    }

export type VariablesReadState = {
  activity: {
    isRefreshingEntries: boolean
    isRefreshingEnvironments: boolean
    isRefreshingRepositories: boolean
  }
  entries: SettingsEntry[]
  environments: GhEnvironmentSummary[]
  globalSearch: {
    error: string | null
    isLoading: boolean
    repository: string
    results: GlobalSearchLoadResult['results']
  }
  hasLoadedEntries: boolean
  hasLoadedEnvironments: boolean
  repositories: GhRepositorySummary[]
  target: {
    environment: string
    repository: string
    scope: SettingsScope
  }
}

export type VariablesReadModel = {
  refresh: () => Promise<void>
  search: (repository: string | null) => Promise<void>
  show: (
    target: VariablesViewTarget,
    options?: { mode?: 'activate' | 'prefetch' },
  ) => Promise<void>
  state: VariablesReadState
}

type VariablesReadModelOperationsImplementation = Pick<
  ReturnType<typeof useVariablesReadModelImplementation>,
  | 'applyEnvironmentChange'
  | 'applyRepositoryChange'
  | 'applyScopeChange'
  | 'loadGlobalSearchForRepository'
  | 'prefetchTarget'
  | 'refreshPageData'
  | 'resetGlobalSearchData'
>

function createVariablesReadModelOperations({
  activeScope,
  implementation,
  selectedEnvironment,
  selectedRepository,
}: {
  activeScope: SettingsScope
  implementation: VariablesReadModelOperationsImplementation
  selectedEnvironment: string
  selectedRepository: string
}): Pick<VariablesReadModel, 'refresh' | 'search' | 'show'> {
  return {
    refresh: () => implementation.refreshPageData({ forceRefresh: true }),
    search: async (repository) => {
      if (repository === null) {
        implementation.resetGlobalSearchData()
        return
      }

      await implementation.loadGlobalSearchForRepository(repository)
    },
    show: async (target, { mode = 'activate' } = {}) => {
      if (mode === 'prefetch') {
        await implementation.prefetchTarget(target)
        return
      }

      if (target.repository !== selectedRepository) {
        await implementation.applyRepositoryChange(target.repository)
      }

      if (target.scope !== activeScope) {
        await implementation.applyScopeChange(target.scope)
      }

      const targetEnvironment =
        'environment' in target ? (target.environment ?? '') : ''

      if (
        isEnvironmentScope(target.scope) &&
        targetEnvironment !== selectedEnvironment
      ) {
        await implementation.applyEnvironmentChange(targetEnvironment)
      }
    },
  }
}

export type VariablesReadModelReconcile = {
  activateCreatedEnvironment: (input: {
    environment: string
    repository: string
    scope: SettingsScope
  }) => Promise<void>
  activateEnvironmentAfterDelete: (input: {
    environments: GhEnvironmentSummary[]
    repository: string
    scope: SettingsScope
  }) => Promise<void>
  clearGlobalSearch: () => void
  refreshEntries: (scope: SettingsScope) => Promise<void>
}

const VariablesReadModelContext = createContext<VariablesReadModel | null>(null)
const VariablesReadModelInternalContext =
  createContext<VariablesReadModelReconcile | null>(null)

export function VariablesReadModelProvider({
  allowSnapshotRestore,
  authIdentity,
  bootstrap,
  children,
  messages,
  navigate,
  search,
  source,
}: {
  allowSnapshotRestore: boolean
  authIdentity: string
  bootstrap: VariablesReadBootstrap
  children: ReactNode
  messages: VariablesMessages
  navigate: NavigateVariablesSearch
  search: VariablesSearch
  source: VariablesReadSource
}) {
  const dataSnapshotKey = getVariablesPageDataSnapshotKey(authIdentity, search)
  const initialState = useMemo(
    () =>
      createVariablesStoreInitialState({
        initialDataSnapshot: readVariablesPageDataSnapshot({
          allowSnapshotRestore,
          dataSnapshotKey,
        }),
        loaderData: bootstrap,
      }),
    [allowSnapshotRestore, bootstrap, dataSnapshotKey],
  )

  return (
    <VariablesStoreProvider initialState={initialState}>
      <VariablesReadModelRuntimeProvider
        allowSnapshotRestore={allowSnapshotRestore}
        authIdentity={authIdentity}
        bootstrap={bootstrap}
        dataSnapshotKey={dataSnapshotKey}
        messages={messages}
        navigate={navigate}
        search={search}
        source={source}
      >
        {children}
      </VariablesReadModelRuntimeProvider>
    </VariablesStoreProvider>
  )
}

function VariablesReadModelRuntimeProvider({
  allowSnapshotRestore,
  authIdentity,
  bootstrap,
  children,
  dataSnapshotKey,
  messages,
  navigate,
  search,
  source,
}: {
  allowSnapshotRestore: boolean
  authIdentity: string
  bootstrap: VariablesReadBootstrap
  children: ReactNode
  dataSnapshotKey: string
  messages: VariablesMessages
  navigate: NavigateVariablesSearch
  search: VariablesSearch
  source: VariablesReadSource
}) {
  const { resourceState, uiState } = useVariablesRouteStore()
  const activeScope = search.scope ?? 'repository-variables'
  const selectedRepository = useMemo(
    () =>
      resolveSelectedRepository({
        initialRepository: bootstrap.initialRepository,
        repositories: resourceState.repositories,
        searchRepository: search.repository,
      }),
    [
      bootstrap.initialRepository,
      resourceState.repositories,
      search.repository,
    ],
  )
  const selectedEnvironment = useMemo(
    () =>
      resolveSelectedEnvironment({
        activeScope,
        environments: resourceState.environments,
        environmentsRepository: resourceState.environmentsRepository,
        searchEnvironment: search.environment,
        selectedRepository,
      }),
    [
      activeScope,
      resourceState.environments,
      resourceState.environmentsRepository,
      search.environment,
      selectedRepository,
    ],
  )

  const updateVariablesSearch: UpdateVariablesSearch = async (
    nextValues,
    { replace = false } = {},
  ) => {
    await navigate({
      replace,
      resetScroll: false,
      search: (previous) => mergeVariablesSearchUpdate(previous, nextValues),
    })
  }

  const implementation = useVariablesReadModelImplementation({
    context: {
      activeScope,
      allowSnapshotRestore,
      authIdentity,
      searchEnvironment: search.environment,
      selectedEnvironment,
      selectedRepository,
      statusAuthenticated: bootstrap.status.authenticated,
      trimmedGlobalSearchQuery: uiState.globalSearchQuery.trim(),
      variablesMessages: messages,
      source,
    },
    navigation: { navigate, updateVariablesSearch },
  })

  const entries = getCurrentEntriesForScope({
    activeScope,
    environmentSecrets: resourceState.environmentSecrets,
    environmentVariables: resourceState.environmentVariables,
    repositorySecrets: resourceState.repositorySecrets,
    repositoryVariables: resourceState.repositoryVariables,
  })
  const hasLoadedEntries = hasLoadedEntriesForScope({
    activeScope,
    environmentSecretsKey: resourceState.environmentSecretsKey,
    environmentVariablesKey: resourceState.environmentVariablesKey,
    repositorySecretsRepository: resourceState.repositorySecretsRepository,
    repositoryVariablesRepository: resourceState.repositoryVariablesRepository,
    selectedEnvironment,
    selectedRepository,
  })

  useEffect(() => {
    writeVariablesPageDataSnapshot({
      dataSnapshotKey,
      initialRepository: selectedRepository || bootstrap.initialRepository,
      loaderData: resourceState,
    })
  }, [
    bootstrap.initialRepository,
    dataSnapshotKey,
    resourceState,
    selectedRepository,
  ])

  const model: VariablesReadModel = {
    ...createVariablesReadModelOperations({
      activeScope,
      implementation,
      selectedEnvironment,
      selectedRepository,
    }),
    state: {
      activity: {
        isRefreshingEntries: uiState.isRefreshingEntries,
        isRefreshingEnvironments: uiState.isRefreshingEnvironments,
        isRefreshingRepositories: uiState.isRefreshingRepositories,
      },
      entries,
      environments: resourceState.environments,
      globalSearch: {
        error: uiState.globalSearchError,
        isLoading: uiState.isGlobalSearchLoading,
        repository: uiState.globalSearchRepository,
        results: uiState.globalSearchResults,
      },
      hasLoadedEntries,
      hasLoadedEnvironments:
        resourceState.environmentsRepository === selectedRepository,
      repositories: resourceState.repositories,
      target: {
        environment: selectedEnvironment,
        repository: selectedRepository,
        scope: activeScope,
      },
    },
  }
  const reconcile: VariablesReadModelReconcile = {
    activateCreatedEnvironment: implementation.activateCreatedEnvironment,
    activateEnvironmentAfterDelete:
      implementation.activateEnvironmentAfterDelete,
    clearGlobalSearch: implementation.resetGlobalSearchData,
    refreshEntries: async (scope) => {
      if (isEnvironmentScope(scope)) {
        await implementation.refreshPageData({ forceRefresh: true })
        return
      }

      await implementation.refreshCurrentEntries({ forceRefresh: true })
    },
  }

  return (
    <VariablesReadModelInternalContext.Provider value={reconcile}>
      <VariablesReadModelContext.Provider value={model}>
        {children}
      </VariablesReadModelContext.Provider>
    </VariablesReadModelInternalContext.Provider>
  )
}

export function useVariablesReadModel() {
  const model = useContext(VariablesReadModelContext)

  if (model === null) {
    throw new Error(
      'useVariablesReadModel must be used within VariablesReadModelProvider.',
    )
  }

  return model
}

export function useVariablesReadModelInternal() {
  const model = useContext(VariablesReadModelInternalContext)

  if (model === null) {
    throw new Error(
      'useVariablesReadModelInternal must be used within VariablesReadModelProvider.',
    )
  }

  return model
}
