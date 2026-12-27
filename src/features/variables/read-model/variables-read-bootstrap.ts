import { redirect } from '@tanstack/react-router'
import type { VariablesSearch } from '#/lib/variables-route-search'
import type { GhRepositorySummary } from '#/server/gh-repository-variables.server'
import type { GhAuthStatus } from '#/server/gh-auth.server'
import { resolvePreferredEnvironmentName } from '#/features/variables/models/variables-helpers'
import {
  loadEntriesByEnvironment,
  withEntryCounts,
} from './environment-entries'
import type {
  VariablesReadBootstrap,
  VariablesReadSource,
} from './variables-read-model'
import { productionVariablesReadBootstrapSource } from './variables-read-source'

export type VariablesReadBootstrapSource = VariablesReadSource & {
  refreshAuthStatus: () => Promise<GhAuthStatus>
}

function createEmptyVariablesReadBootstrap(
  status: VariablesReadBootstrap['status'],
): VariablesReadBootstrap {
  return {
    environmentSecrets: [],
    environmentSecretsKey: '',
    environmentVariables: [],
    environmentVariablesKey: '',
    environments: [],
    environmentsRepository: '',
    initialRepository: '',
    repositories: [],
    repositorySecrets: [],
    repositorySecretsRepository: '',
    repositoryVariables: [],
    repositoryVariablesRepository: '',
    status,
  }
}

function resolveInitialRepository(
  repositories: GhRepositorySummary[],
  requestedRepository?: string,
) {
  if (
    requestedRepository &&
    repositories.some(
      (repository) => repository.nameWithOwner === requestedRepository,
    )
  ) {
    return requestedRepository
  }

  return repositories[0]?.nameWithOwner ?? ''
}

// An early read may turn out not to be needed. Its failure only matters to
// whoever awaits it, so it must not surface as an unhandled rejection.
function startEarly<T>(read: Promise<T>) {
  read.catch(() => {})
  return read
}

async function loadEnvironmentTarget(
  source: VariablesReadSource,
  repository: string,
  activeScope: 'environment-secrets' | 'environment-variables',
  requestedEnvironment?: string,
): Promise<Partial<VariablesReadBootstrap>> {
  const loadEntries = (environmentNames: string[]) =>
    loadEntriesByEnvironment(source, {
      environmentNames,
      repository,
      scope: activeScope,
    })
  const requestedEntries = startEarly(
    loadEntries(requestedEnvironment ? [requestedEnvironment] : []),
  )
  const environments = await source.getRepositoryEnvironments({
    data: { repository },
  })
  const environmentNames = environments.map(({ name }) => name)
  // Without a valid request, the first environment that has entries is shown,
  // so every environment has to be listed before choosing.
  const entries = await (requestedEnvironment &&
  environmentNames.includes(requestedEnvironment)
    ? requestedEntries
    : loadEntries(environmentNames))
  const countedEnvironments = withEntryCounts(environments, entries)
  const environmentName = resolvePreferredEnvironmentName({
    activeScope,
    environments: countedEnvironments,
    requestedEnvironment,
  })
  const target = {
    environments: countedEnvironments,
    environmentsRepository: repository,
  }

  if (!environmentName) {
    return target
  }

  const environmentKey = `${repository}:${environmentName}`

  return activeScope === 'environment-variables'
    ? {
        ...target,
        environmentVariables:
          entries.variables.find(
            (entry) => entry.environmentName === environmentName,
          )?.variables ?? [],
        environmentVariablesKey: environmentKey,
      }
    : {
        ...target,
        environmentSecrets:
          entries.secrets.find(
            (entry) => entry.environmentName === environmentName,
          )?.secrets ?? [],
        environmentSecretsKey: environmentKey,
      }
}

async function loadTarget(
  source: VariablesReadSource,
  repository: string,
  search: VariablesSearch,
): Promise<Partial<VariablesReadBootstrap>> {
  const activeScope = search.scope ?? 'repository-variables'

  if (activeScope === 'repository-variables') {
    return {
      repositoryVariables: await source.getRepositoryVariables({
        data: { repository },
      }),
      repositoryVariablesRepository: repository,
    }
  }

  if (activeScope === 'repository-secrets') {
    return {
      repositorySecrets: await source.getRepositorySecrets({
        data: { repository },
      }),
      repositorySecretsRepository: repository,
    }
  }

  return loadEnvironmentTarget(
    source,
    repository,
    activeScope,
    search.environment,
  )
}

export function createVariablesReadBootstrapLoader(
  source: VariablesReadBootstrapSource,
) {
  return async function loadVariablesReadBootstrap(
    search: VariablesSearch,
  ): Promise<VariablesReadBootstrap> {
    // Every read is a slow `gh` call, so start them together. Nothing is used
    // until the auth check confirms the session.
    const pendingStatus = source.refreshAuthStatus()
    const pendingRepositories = startEarly(source.getManageableRepositories())
    const requestedTarget = search.repository
      ? startEarly(loadTarget(source, search.repository, search))
      : null
    const status = await pendingStatus

    if (!status.authenticated) {
      throw redirect({ to: '/connect' })
    }

    const repositories = await pendingRepositories
    const initialRepository = resolveInitialRepository(
      repositories,
      search.repository,
    )
    const data: VariablesReadBootstrap = {
      ...createEmptyVariablesReadBootstrap(status),
      initialRepository,
      repositories,
    }

    if (!initialRepository) {
      return data
    }

    const target = await (requestedTarget &&
    initialRepository === search.repository
      ? requestedTarget
      : loadTarget(source, initialRepository, search))

    return { ...data, ...target }
  }
}

export const loadVariablesReadBootstrap = createVariablesReadBootstrapLoader(
  productionVariablesReadBootstrapSource,
)
