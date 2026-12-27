import {
  getEnvironmentSecrets,
  getEnvironmentVariables,
  getRepositoryEnvironments,
  getRepositorySecrets,
  getSecretsByEnvironment,
  getVariablesByEnvironment,
} from '#/server/gh-actions-settings.functions'
import { refreshLocalGhAuthStatus } from '#/server/gh-auth.functions'
import {
  getManageableRepositories,
  getRepositoryVariables,
} from '#/server/gh-repository-variables.functions'
import type { VariablesReadSource } from './variables-read-model'
import type { VariablesReadBootstrapSource } from './variables-read-bootstrap'

export const productionVariablesReadSource: VariablesReadSource = {
  getEnvironmentSecrets,
  getEnvironmentVariables,
  getManageableRepositories,
  getRepositoryEnvironments,
  getRepositorySecrets,
  getRepositoryVariables,
  getSecretsByEnvironment,
  getVariablesByEnvironment,
}

export const productionVariablesReadBootstrapSource: VariablesReadBootstrapSource =
  {
    ...productionVariablesReadSource,
    refreshAuthStatus: refreshLocalGhAuthStatus,
  }
