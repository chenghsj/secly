import { redirect } from '@tanstack/react-router'
import type { VariablesSearch } from '#/lib/variables-route-search'
import type { GhRepositorySummary } from '#/server/gh-repository-variables.server'
import type { GhAuthStatus } from '#/server/gh-auth.server'
import { resolvePreferredEnvironmentName } from '#/features/variables/models/variables-helpers'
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

export function createVariablesReadBootstrapLoader(
  source: VariablesReadBootstrapSource,
) {
  return async function loadVariablesReadBootstrap(
    search: VariablesSearch,
  ): Promise<VariablesReadBootstrap> {
    const status = await source.refreshAuthStatus()

    if (!status.authenticated) {
      throw redirect({ to: '/connect' })
    }

    const repositories = await source.getManageableRepositories()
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

    const activeScope = search.scope ?? 'repository-variables'

    if (activeScope === 'repository-variables') {
      data.repositoryVariables = await source.getRepositoryVariables({
        data: { repository: initialRepository },
      })
      data.repositoryVariablesRepository = initialRepository
      return data
    }

    if (activeScope === 'repository-secrets') {
      data.repositorySecrets = await source.getRepositorySecrets({
        data: { repository: initialRepository },
      })
      data.repositorySecretsRepository = initialRepository
      return data
    }

    data.environments = await source.getRepositoryEnvironments({
      data: { repository: initialRepository },
    })
    data.environmentsRepository = initialRepository

    const initialEnvironment = resolvePreferredEnvironmentName({
      activeScope,
      environments: data.environments,
      requestedEnvironment: search.environment,
    })

    if (!initialEnvironment) {
      return data
    }

    if (activeScope === 'environment-variables') {
      data.environmentVariables = await source.getEnvironmentVariables({
        data: {
          environmentName: initialEnvironment,
          repository: initialRepository,
        },
      })
      data.environmentVariablesKey = `${initialRepository}:${initialEnvironment}`
      return data
    }

    data.environmentSecrets = await source.getEnvironmentSecrets({
      data: {
        environmentName: initialEnvironment,
        repository: initialRepository,
      },
    })
    data.environmentSecretsKey = `${initialRepository}:${initialEnvironment}`

    return data
  }
}

export const loadVariablesReadBootstrap = createVariablesReadBootstrapLoader(
  productionVariablesReadBootstrapSource,
)
