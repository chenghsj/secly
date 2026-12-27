import type {
  GhEnvironmentSecrets,
  GhEnvironmentSummary,
  GhEnvironmentVariables,
} from '#/server/gh-actions-settings.server'
import type { SettingsScope } from '#/lib/variables-route-search'
import type { VariablesReadSource } from './variables-read-model'

export type EntriesByEnvironment = {
  secrets: GhEnvironmentSecrets[]
  variables: GhEnvironmentVariables[]
}

/** Lists the scope's kind of entry for several environments in one request. */
export async function loadEntriesByEnvironment(
  source: VariablesReadSource,
  {
    environmentNames,
    repository,
    scope,
    signal,
  }: {
    environmentNames: string[]
    repository: string
    scope: SettingsScope
    signal?: AbortSignal
  },
): Promise<EntriesByEnvironment> {
  if (environmentNames.length === 0) {
    return { secrets: [], variables: [] }
  }

  const request = {
    data: { environmentNames, repository },
    ...(signal ? { signal } : {}),
  }

  return scope === 'environment-secrets'
    ? { secrets: await source.getSecretsByEnvironment(request), variables: [] }
    : {
        secrets: [],
        variables: await source.getVariablesByEnvironment(request),
      }
}

/** Fills in the entry counts that the given lists reveal. */
export function withEntryCounts(
  environments: GhEnvironmentSummary[],
  { secrets = [], variables = [] }: Partial<EntriesByEnvironment>,
): GhEnvironmentSummary[] {
  const secretCounts = new Map(
    secrets.map((entry) => [entry.environmentName, entry.secrets.length]),
  )
  const variableCounts = new Map(
    variables.map((entry) => [entry.environmentName, entry.variables.length]),
  )

  return environments.map((environment) => ({
    ...environment,
    secretCount: secretCounts.get(environment.name) ?? environment.secretCount,
    variableCount:
      variableCounts.get(environment.name) ?? environment.variableCount,
  }))
}
