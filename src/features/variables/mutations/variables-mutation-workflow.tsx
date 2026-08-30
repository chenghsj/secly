import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import type { SettingsScope } from '#/lib/variables-route-search'
import type {
  BulkVariableDraft,
  SettingsEntry,
  VariablesMessages,
} from '#/features/variables/domain/variables-types'
import {
  formatMessage,
  getCountLabel,
  getScopeConfig,
  getTargetLabel,
  isSecretScope,
  upsertEntryList,
} from '#/features/variables/models/variables-helpers'
import type { VariablesStore } from '#/features/variables/state/variables-store'
import { useVariablesStore } from '#/features/variables/state/variables-store'
import { useVariablesReadModelInternal } from '#/features/variables/read-model/variables-read-model'
import type { GhEnvironmentSummary } from '#/server/gh-actions-settings.server'

export type VariablesTarget =
  | {
      repository: string
      scope: 'repository-variables' | 'repository-secrets'
    }
  | {
      environment: string
      repository: string
      scope: 'environment-variables' | 'environment-secrets'
    }

export type VariablesMutationCommand =
  | {
      kind: 'entry.save'
      name: string
      origin:
        | { kind: 'entry-editor' }
        | { kind: 'global-search'; resultId: string }
      target: VariablesTarget
      value: string
    }
  | {
      entries: readonly BulkVariableDraft[]
      kind: 'entries.save-bulk'
      target: VariablesTarget
    }
  | {
      kind: 'entries.delete'
      names: readonly string[]
      target: VariablesTarget
      targetLabel: string
    }
  | {
      kind: 'environment.create'
      name: string
      repository: string
      scope: SettingsScope
    }
  | {
      kind: 'environment.delete'
      name: string
      repository: string
      scope: SettingsScope
    }
  | {
      kind: 'entry.set-lock'
      locked: boolean
      name: string
      target: VariablesTarget
    }

export type VariablesMutationOutcome = {
  changed: number
  status: 'failed' | 'succeeded'
}

export type VariablesMutationSource = {
  createEnvironment: (input: {
    name: string
    repository: string
  }) => Promise<GhEnvironmentSummary>
  deleteEntry: (input: {
    name: string
    target: VariablesTarget
  }) => Promise<void>
  deleteEnvironment: (input: {
    name: string
    repository: string
  }) => Promise<void>
  saveEntry: (input: {
    name: string
    target: VariablesTarget
    value: string
  }) => Promise<{ created: boolean; entry: SettingsEntry }>
  setLock: (input: {
    locked: boolean
    name: string
    target: VariablesTarget
  }) => Promise<void>
}

type VariablesMutationReadModel = {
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

type VariablesMutationFeedback = {
  error: (title: string, options?: { description?: string }) => void
  success: (title: string, options?: { description?: string }) => void
}

type VariablesMutationDependencies = {
  feedback: VariablesMutationFeedback
  messages: VariablesMessages
  readModel: VariablesMutationReadModel
  source: VariablesMutationSource
  store: VariablesStore
}

export type VariablesMutationWorkflow = {
  execute: (
    command: VariablesMutationCommand,
  ) => Promise<VariablesMutationOutcome>
}

export function createVariablesMutationWorkflow({
  feedback,
  messages,
  readModel,
  source,
  store,
}: VariablesMutationDependencies): VariablesMutationWorkflow {
  async function execute(
    command: VariablesMutationCommand,
  ): Promise<VariablesMutationOutcome> {
    switch (command.kind) {
      case 'entry.save':
        return executeSaveEntry(command)
      case 'entries.save-bulk':
        return executeSaveBulk(command)
      case 'entries.delete':
        return executeDeleteEntries(command)
      case 'environment.create':
        return executeCreateEnvironment(command)
      case 'environment.delete':
        return executeDeleteEnvironment(command)
      case 'entry.set-lock':
        return executeSetLock(command)
    }
  }

  async function executeSaveEntry(
    command: Extract<VariablesMutationCommand, { kind: 'entry.save' }>,
  ): Promise<VariablesMutationOutcome> {
    const usesEntryEditor = command.origin.kind === 'entry-editor'

    if (usesEntryEditor) {
      store.setIsSaving(true)
    }

    try {
      const result = await source.saveEntry(command)
      upsertTargetEntry(store, command.target, result.entry)

      if (command.origin.kind === 'global-search') {
        const resultId = command.origin.resultId
        store.setGlobalSearchResults((current) =>
          current.map((item) =>
            item.id === resultId ? { ...item, ...result.entry } : item,
          ),
        )
      } else {
        readModel.clearGlobalSearch()
        store.closeEntryEditorImmediately()
        await tryRefreshEntries(command.target.scope)
      }

      showEntrySavedFeedback(
        feedback,
        messages,
        command.target,
        result.entry,
        result.created,
      )

      return { changed: 1, status: 'succeeded' }
    } catch (error) {
      if (command.origin.kind === 'global-search') {
        throw error
      }

      const scopeConfig = getScopeConfig(messages, command.target.scope)
      feedback.error(
        formatMessage(messages.errors.saveFailed, {
          entry: scopeConfig.entryLabel,
        }),
        {
          description:
            error instanceof Error
              ? error.message
              : formatMessage(messages.errors.saveFailed, {
                  entry: scopeConfig.entryLabel,
                }),
        },
      )
      return { changed: 0, status: 'failed' }
    } finally {
      if (usesEntryEditor) {
        store.setIsSaving(false)
      }
    }
  }

  async function executeSaveBulk(
    command: Extract<VariablesMutationCommand, { kind: 'entries.save-bulk' }>,
  ): Promise<VariablesMutationOutcome> {
    let changed = 0
    store.setIsBulkSaving(true)

    try {
      for (const entry of command.entries) {
        const result = await source.saveEntry({
          name: entry.name,
          target: command.target,
          value: entry.value,
        })
        upsertTargetEntry(store, command.target, result.entry)
        changed += 1
      }

      await tryRefreshEntries(command.target.scope)
      readModel.clearGlobalSearch()
      store.closeEntryEditorImmediately()

      const scopeConfig = getScopeConfig(messages, command.target.scope)
      feedback.success(messages.feedback.bulkComplete, {
        description: formatMessage(messages.feedback.bulkCompleteDescription, {
          count: changed,
          entries: getCountLabel(
            changed,
            scopeConfig.entryLabel,
            scopeConfig.entryPluralLabel,
          ),
          target: getTargetLabel(
            command.target.repository,
            getTargetEnvironment(command.target),
            command.target.scope,
          ),
        }),
      })
      return { changed, status: 'succeeded' }
    } catch (error) {
      await tryRefreshEntries(command.target.scope)
      readModel.clearGlobalSearch()
      feedback.error(messages.feedback.bulkStopped, {
        description:
          error instanceof Error
            ? `${messages.feedback.bulkStoppedDescription} ${error.message}`
            : messages.feedback.bulkStoppedDescription,
      })
      return { changed, status: 'failed' }
    } finally {
      store.setIsBulkSaving(false)
    }
  }

  async function executeDeleteEntries(
    command: Extract<VariablesMutationCommand, { kind: 'entries.delete' }>,
  ): Promise<VariablesMutationOutcome> {
    const deletedNames: string[] = []
    const scopeConfig = getScopeConfig(messages, command.target.scope)
    store.setIsDeletingEntries(true)

    try {
      for (const name of command.names) {
        await source.deleteEntry({ name, target: command.target })
        deletedNames.push(name)
      }

      await reconcileDeletedEntries(command, deletedNames, true)
      feedback.success(
        formatMessage(messages.feedback.entriesDeleted, {
          count: deletedNames.length,
          entries: getCountLabel(
            deletedNames.length,
            scopeConfig.entryLabel,
            scopeConfig.entryPluralLabel,
          ),
        }),
        {
          description: formatMessage(
            messages.feedback.entriesDeletedDescription,
            {
              count: deletedNames.length,
              entries: getCountLabel(
                deletedNames.length,
                scopeConfig.entryLabel,
                scopeConfig.entryPluralLabel,
              ),
              target: command.targetLabel,
            },
          ),
        },
      )
      store.setPendingDelete(null)
      return { changed: deletedNames.length, status: 'succeeded' }
    } catch (error) {
      if (deletedNames.length > 0) {
        await reconcileDeletedEntries(command, deletedNames, false)
      }

      feedback.error(
        formatMessage(messages.errors.deleteSelectedFailed, {
          entries: getCountLabel(
            command.names.length,
            scopeConfig.entryLabel,
            scopeConfig.entryPluralLabel,
          ),
        }),
        {
          description:
            error instanceof Error
              ? error.message
              : formatMessage(messages.errors.deleteSelectedFailed, {
                  entries: getCountLabel(
                    command.names.length,
                    scopeConfig.entryLabel,
                    scopeConfig.entryPluralLabel,
                  ),
                }),
        },
      )
      store.setPendingDelete(null)
      return { changed: deletedNames.length, status: 'failed' }
    } finally {
      store.setIsDeletingEntries(false)
    }
  }

  async function reconcileDeletedEntries(
    command: Extract<VariablesMutationCommand, { kind: 'entries.delete' }>,
    deletedNames: string[],
    clearTableEditing: boolean,
  ) {
    removeTargetEntries(store, command.target, deletedNames)
    readModel.clearGlobalSearch()
    await tryRefreshEntries(command.target.scope)
    store.setSelectedEntryNames((current) =>
      current.filter((name) => !deletedNames.includes(name)),
    )

    if (
      store.editingEntryName &&
      deletedNames.includes(store.editingEntryName)
    ) {
      store.closeEntryEditorImmediately()
    }

    if (clearTableEditing) {
      store.clearTableEditing()
    }
  }

  async function executeCreateEnvironment(
    command: Extract<VariablesMutationCommand, { kind: 'environment.create' }>,
  ): Promise<VariablesMutationOutcome> {
    store.setIsCreatingEnvironment(true)

    let environment: GhEnvironmentSummary

    try {
      environment = await source.createEnvironment(command)
    } catch (error) {
      feedback.error(messages.errors.createEnvironmentFailed, {
        description:
          error instanceof Error
            ? error.message
            : messages.errors.createEnvironmentFailed,
      })
      store.setIsCreatingEnvironment(false)
      return { changed: 0, status: 'failed' }
    }

    store.setEnvironments((current) => upsertEntryList(current, environment))
    store.setEnvironmentsRepository(command.repository)
    readModel.clearGlobalSearch()
    store.clearEnvironmentEditing()
    store.closeEnvironmentCreateImmediately()
    await tryReconcileEnvironment(() =>
      readModel.activateCreatedEnvironment({
        environment: environment.name,
        repository: command.repository,
        scope: command.scope,
      }),
    )

    feedback.success(messages.feedback.environmentCreated, {
      description: formatMessage(
        messages.feedback.environmentCreatedDescription,
        { name: environment.name, repository: command.repository },
      ),
    })
    store.setIsCreatingEnvironment(false)
    return { changed: 1, status: 'succeeded' }
  }

  async function executeDeleteEnvironment(
    command: Extract<VariablesMutationCommand, { kind: 'environment.delete' }>,
  ): Promise<VariablesMutationOutcome> {
    store.setIsDeletingEnvironment(true)

    try {
      await source.deleteEnvironment(command)
    } catch (error) {
      feedback.error(messages.errors.deleteEnvironmentFailed, {
        description:
          error instanceof Error
            ? error.message
            : messages.errors.deleteEnvironmentFailed,
      })
      store.setIsDeletingEnvironment(false)
      return { changed: 0, status: 'failed' }
    }

    const remainingEnvironments = store.environments.filter(
      (environment) => environment.name !== command.name,
    )

    readModel.clearGlobalSearch()
    store.setEnvironments(remainingEnvironments)
    store.setEnvironmentsRepository(command.repository)
    store.closeEntryEditorImmediately()
    store.clearTableEditing()
    store.clearEnvironmentEditing()
    store.closeEnvironmentCreateImmediately()
    await tryReconcileEnvironment(() =>
      readModel.activateEnvironmentAfterDelete({
        environments: remainingEnvironments,
        repository: command.repository,
        scope: command.scope,
      }),
    )

    feedback.success(messages.feedback.environmentDeleted, {
      description: formatMessage(
        messages.feedback.environmentDeletedDescription,
        { name: command.name, repository: command.repository },
      ),
    })
    store.setPendingDelete(null)
    store.setIsDeletingEnvironment(false)
    return { changed: 1, status: 'succeeded' }
  }

  async function executeSetLock(
    command: Extract<VariablesMutationCommand, { kind: 'entry.set-lock' }>,
  ): Promise<VariablesMutationOutcome> {
    try {
      await source.setLock(command)
      updateTargetLock(store, command.target, command.name, command.locked)
      feedback.success(
        command.locked
          ? `Locked ${command.name} successfully.`
          : `Unlocked ${command.name} successfully.`,
      )
      return { changed: 1, status: 'succeeded' }
    } catch (error) {
      feedback.error('Failed to toggle lock', {
        description: error instanceof Error ? error.message : 'Unknown error',
      })
      return { changed: 0, status: 'failed' }
    }
  }

  async function tryRefreshEntries(scope: SettingsScope) {
    try {
      await readModel.refreshEntries(scope)
    } catch {
      // The remote mutation already succeeded; reconciliation is best effort.
    }
  }

  async function tryReconcileEnvironment(reconcile: () => Promise<void>) {
    try {
      await reconcile()
    } catch {
      // The remote mutation already succeeded; reconciliation is best effort.
    }
  }

  return { execute }
}

function getTargetEnvironment(target: VariablesTarget) {
  return 'environment' in target ? target.environment : ''
}

export function createVariablesTarget({
  environment,
  repository,
  scope,
}: {
  environment: string
  repository: string
  scope: SettingsScope
}): VariablesTarget {
  if (scope === 'repository-variables' || scope === 'repository-secrets') {
    return { repository, scope }
  }

  return { environment, repository, scope }
}

function upsertTargetEntry(
  store: VariablesStore,
  target: VariablesTarget,
  entry: SettingsEntry,
) {
  switch (target.scope) {
    case 'repository-variables':
      store.setRepositoryVariables((current) =>
        upsertEntryList(current, entry as (typeof current)[number]),
      )
      store.setRepositoryVariablesRepository(target.repository)
      return
    case 'repository-secrets':
      store.setRepositorySecrets((current) =>
        upsertEntryList(current, entry as (typeof current)[number]),
      )
      store.setRepositorySecretsRepository(target.repository)
      return
    case 'environment-variables':
      store.setEnvironmentVariables((current) =>
        upsertEntryList(current, entry as (typeof current)[number]),
      )
      store.setEnvironmentVariablesKey(
        `${target.repository}:${target.environment}`,
      )
      return
    case 'environment-secrets':
      store.setEnvironmentSecrets((current) =>
        upsertEntryList(current, entry as (typeof current)[number]),
      )
      store.setEnvironmentSecretsKey(
        `${target.repository}:${target.environment}`,
      )
  }
}

function removeTargetEntries(
  store: VariablesStore,
  target: VariablesTarget,
  names: readonly string[],
) {
  const deletedNames = new Set(names)
  const removeDeleted = <TEntry extends { name: string }>(current: TEntry[]) =>
    current.filter((entry) => !deletedNames.has(entry.name))

  switch (target.scope) {
    case 'repository-variables':
      store.setRepositoryVariables(removeDeleted)
      return
    case 'repository-secrets':
      store.setRepositorySecrets(removeDeleted)
      return
    case 'environment-variables':
      store.setEnvironmentVariables(removeDeleted)
      return
    case 'environment-secrets':
      store.setEnvironmentSecrets(removeDeleted)
  }
}

function updateTargetLock(
  store: VariablesStore,
  target: VariablesTarget,
  name: string,
  locked: boolean,
) {
  const update = <TEntry extends { name: string }>(current: TEntry[]) =>
    current.map((entry) =>
      entry.name === name ? { ...entry, isLocked: locked } : entry,
    )

  switch (target.scope) {
    case 'repository-variables':
      store.setRepositoryVariables(update)
      return
    case 'repository-secrets':
      store.setRepositorySecrets(update)
      return
    case 'environment-variables':
      store.setEnvironmentVariables(update)
      return
    case 'environment-secrets':
      store.setEnvironmentSecrets(update)
  }
}

function showEntrySavedFeedback(
  feedback: VariablesMutationFeedback,
  messages: VariablesMessages,
  target: VariablesTarget,
  entry: SettingsEntry,
  created: boolean,
) {
  const scopeConfig = getScopeConfig(messages, target.scope)
  feedback.success(
    formatMessage(
      created ? messages.feedback.created : messages.feedback.updated,
      { entryTitle: scopeConfig.entryTitle },
    ),
    {
      description: formatMessage(
        isSecretScope(target.scope)
          ? messages.feedback.metadataAvailableInTarget
          : messages.feedback.savedInTarget,
        {
          name: entry.name,
          target: getTargetLabel(
            target.repository,
            getTargetEnvironment(target),
            target.scope,
          ),
        },
      ),
    },
  )
}

const VariablesMutationWorkflowContext =
  createContext<VariablesMutationWorkflow | null>(null)

export function VariablesMutationWorkflowProvider({
  children,
  messages,
  source,
}: {
  children: ReactNode
  messages: VariablesMessages
  source: VariablesMutationSource
}) {
  const store = useVariablesStore((state) => state)
  const readModelInternal = useVariablesReadModelInternal()
  const workflow = createVariablesMutationWorkflow({
    feedback: {
      error: toast.error,
      success: toast.success,
    },
    messages,
    readModel: {
      activateCreatedEnvironment: readModelInternal.activateCreatedEnvironment,
      activateEnvironmentAfterDelete:
        readModelInternal.activateEnvironmentAfterDelete,
      clearGlobalSearch: readModelInternal.clearGlobalSearch,
      refreshEntries: readModelInternal.refreshEntries,
    },
    source,
    store,
  })

  return (
    <VariablesMutationWorkflowContext.Provider value={workflow}>
      {children}
    </VariablesMutationWorkflowContext.Provider>
  )
}

export function useVariablesMutationWorkflow() {
  const workflow = useContext(VariablesMutationWorkflowContext)

  if (workflow === null) {
    throw new Error(
      'useVariablesMutationWorkflow must be used within VariablesMutationWorkflowProvider.',
    )
  }

  return workflow
}
