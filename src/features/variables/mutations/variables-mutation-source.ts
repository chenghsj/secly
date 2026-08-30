import {
  addRepositoryEnvironment,
  removeEnvironmentSecret,
  removeEnvironmentVariable,
  removeRepositoryEnvironment,
  removeRepositorySecret,
  saveEnvironmentSecret,
  saveEnvironmentVariable,
  saveRepositorySecret,
} from '#/server/gh-actions-settings.functions'
import {
  removeRepositoryVariable,
  saveRepositoryVariable,
  toggleVariableLock,
} from '#/server/gh-repository-variables.functions'
import type {
  VariablesMutationSource,
  VariablesTarget,
} from './variables-mutation-workflow'

export const productionVariablesMutationSource: VariablesMutationSource = {
  createEnvironment: ({ name, repository }) =>
    addRepositoryEnvironment({
      data: { environmentName: name, repository },
    }),
  deleteEntry: ({ name, target }) => {
    if (target.scope === 'repository-variables') {
      return removeRepositoryVariable({
        data: { name, repository: target.repository },
      })
    }

    if (target.scope === 'repository-secrets') {
      return removeRepositorySecret({
        data: { name, repository: target.repository },
      })
    }

    if (target.scope === 'environment-variables') {
      return removeEnvironmentVariable({
        data: {
          environmentName: getTargetEnvironment(target),
          name,
          repository: target.repository,
        },
      })
    }

    return removeEnvironmentSecret({
      data: {
        environmentName: getTargetEnvironment(target),
        name,
        repository: target.repository,
      },
    })
  },
  deleteEnvironment: ({ name, repository }) =>
    removeRepositoryEnvironment({
      data: { environmentName: name, repository },
    }),
  saveEntry: async ({ name, target, value }) => {
    if (target.scope === 'repository-variables') {
      const result = await saveRepositoryVariable({
        data: { name, repository: target.repository, value },
      })
      return { created: result.created, entry: result.variable }
    }

    if (target.scope === 'repository-secrets') {
      const result = await saveRepositorySecret({
        data: { name, repository: target.repository, value },
      })
      return { created: result.created, entry: result.secret }
    }

    if (target.scope === 'environment-variables') {
      const result = await saveEnvironmentVariable({
        data: {
          environmentName: target.environment,
          name,
          repository: target.repository,
          value,
        },
      })
      return { created: result.created, entry: result.variable }
    }

    const result = await saveEnvironmentSecret({
      data: {
        environmentName: getTargetEnvironment(target),
        name,
        repository: target.repository,
        value,
      },
    })
    return { created: result.created, entry: result.secret }
  },
  setLock: ({ locked, name, target }) =>
    toggleVariableLock({
      data: {
        environmentName: getTargetEnvironment(target),
        isLocked: locked,
        name,
        repository: target.repository,
        scope: target.scope,
      },
    }).then(() => undefined),
}

function getTargetEnvironment(target: VariablesTarget) {
  return 'environment' in target ? target.environment : ''
}
