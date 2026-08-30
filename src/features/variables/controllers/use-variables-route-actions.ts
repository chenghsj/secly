import type { SettingsScope } from '#/lib/variables-route-search'
import {
  openEntryEditorForScope,
  startCreateEntryEditor,
} from '#/features/variables/domain/variables-entry-editor'
import {
  createVariablesTarget,
  useVariablesMutationWorkflow,
} from '#/features/variables/mutations/variables-mutation-workflow'
import {
  formatMessage,
  getScopeConfig,
  isEnvironmentScope,
} from '#/features/variables/models/variables-helpers'
import type {
  GlobalSearchResult,
  SettingsEntry,
  VariablesMessages,
} from '#/features/variables/domain/variables-types'
import { useVariablesStore } from '#/features/variables/state/variables-store'
import { useShallow } from 'zustand/react/shallow'

type RouteActionSelection = {
  activeScope: SettingsScope
  allFilteredEntriesSelected: boolean
  editingEntryName: string | null
  environmentName: string
  filteredEntries: SettingsEntry[]
  isGlobalSearchDialogOpen: boolean
  selectedEnvironment: string
  selectedRepository: string
}

export function useVariablesRouteActions({
  selection: {
    activeScope,
    allFilteredEntriesSelected,
    editingEntryName,
    environmentName,
    filteredEntries,
    isGlobalSearchDialogOpen,
    selectedEnvironment,
    selectedRepository,
  },
  variablesMessages,
}: {
  selection: RouteActionSelection
  variablesMessages: VariablesMessages
}) {
  const { execute } = useVariablesMutationWorkflow()
  const store = useVariablesStore(
    useShallow((state) => ({
      clearEntryEditorDrafts: state.clearEntryEditorDrafts,
      setEditingEntryName: state.setEditingEntryName,
      setEntryEditorContext: state.setEntryEditorContext,
      setEnvironmentName: state.setEnvironmentName,
      setEnvironmentNameError: state.setEnvironmentNameError,
      setEnvironmentSelectionError: state.setEnvironmentSelectionError,
      setIsEntryEditorOpen: state.setIsEntryEditorOpen,
      setIsEnvironmentCreateOpen: state.setIsEnvironmentCreateOpen,
      setIsGlobalSearchDialogOpen: state.setIsGlobalSearchDialogOpen,
      setName: state.setName,
      setRepositoryError: state.setRepositoryError,
      setSelectedEntryNames: state.setSelectedEntryNames,
      setShouldRestoreGlobalSearchAfterEditorClose:
        state.setShouldRestoreGlobalSearchAfterEditorClose,
      setValue: state.setValue,
    })),
  )
  function startCreateEntry() {
    const scopeConfig = getScopeConfig(variablesMessages, activeScope)

    store.setRepositoryError(null)
    store.setEnvironmentSelectionError(null)

    if (!selectedRepository) {
      store.setRepositoryError(
        formatMessage(
          variablesMessages.validation.selectRepositoryBeforeSaving,
          {
            entry: scopeConfig.entryLabel,
          },
        ),
      )
      return
    }

    if (isEnvironmentScope(activeScope) && !selectedEnvironment) {
      store.setEnvironmentSelectionError(
        variablesMessages.validation.selectEnvironmentBeforeSaving,
      )
      return
    }

    startCreateEntryEditor(
      {
        clearEntryEditorDrafts: store.clearEntryEditorDrafts,
        setEntryEditorContext: store.setEntryEditorContext,
        setIsEntryEditorOpen: store.setIsEntryEditorOpen,
        setIsGlobalSearchDialogOpen: store.setIsGlobalSearchDialogOpen,
        setShouldRestoreGlobalSearchAfterEditorClose:
          store.setShouldRestoreGlobalSearchAfterEditorClose,
      },
      {
        activeScope,
        selectedEnvironment,
        selectedRepository,
      },
    )
  }

  function openEnvironmentCreate() {
    store.setRepositoryError(null)
    store.setEnvironmentNameError(null)

    if (!selectedRepository) {
      store.setRepositoryError(
        variablesMessages.validation.selectRepositoryBeforeCreateEnvironment,
      )
      return
    }

    store.setEnvironmentName('')
    store.setIsEnvironmentCreateOpen(true)
  }

  function applyEditEntryForScope(entry: SettingsEntry, scope: SettingsScope) {
    store.setRepositoryError(null)
    store.setEnvironmentSelectionError(null)

    openEntryEditorForScope(
      {
        clearEntryEditorDrafts: store.clearEntryEditorDrafts,
        setEditingEntryName: store.setEditingEntryName,
        setEntryEditorContext: store.setEntryEditorContext,
        setIsEntryEditorOpen: store.setIsEntryEditorOpen,
        setIsGlobalSearchDialogOpen: store.setIsGlobalSearchDialogOpen,
        setName: store.setName,
        setShouldRestoreGlobalSearchAfterEditorClose:
          store.setShouldRestoreGlobalSearchAfterEditorClose,
        setValue: store.setValue,
      },
      {
        activeScope,
        entry,
        isGlobalSearchDialogOpen,
        scope,
        selectedEnvironment,
        selectedRepository,
      },
    )
  }

  function startEditingEntry(entry: SettingsEntry) {
    if (editingEntryName === entry.name) {
      return
    }

    applyEditEntryForScope(entry, activeScope)
  }

  async function saveGlobalSearchResult(
    result: GlobalSearchResult,
    newValue: string,
  ) {
    await execute({
      kind: 'entry.save',
      name: result.name,
      origin: { kind: 'global-search', resultId: result.id },
      target: createVariablesTarget({
        environment: result.environmentName ?? '',
        repository: result.repository,
        scope: result.scope,
      }),
      value: newValue,
    })
  }

  function toggleAllFilteredEntries() {
    store.setSelectedEntryNames((current: string[]) => {
      const currentSelection = new Set(current)

      if (allFilteredEntriesSelected) {
        filteredEntries.forEach((entry) => {
          if (!entry.isLocked) {
            currentSelection.delete(entry.name)
          }
        })
      } else {
        filteredEntries.forEach((entry) => {
          if (!entry.isLocked) {
            currentSelection.add(entry.name)
          }
        })
      }

      return Array.from(currentSelection)
    })
  }

  async function handleCreateEnvironment() {
    store.setRepositoryError(null)
    store.setEnvironmentNameError(null)

    if (!selectedRepository) {
      store.setRepositoryError(
        variablesMessages.validation.selectRepositoryBeforeCreateEnvironment,
      )
      return
    }

    const trimmedEnvironmentName = environmentName.trim()

    if (!trimmedEnvironmentName) {
      store.setEnvironmentNameError(
        variablesMessages.validation.environmentNameRequired,
      )
      return
    }

    await execute({
      kind: 'environment.create',
      name: trimmedEnvironmentName,
      repository: selectedRepository,
      scope: activeScope,
    })
  }

  async function toggleVariableLock(entryName: string, isLocked: boolean) {
    await execute({
      kind: 'entry.set-lock',
      locked: isLocked,
      name: entryName,
      target: createVariablesTarget({
        environment: selectedEnvironment,
        repository: selectedRepository,
        scope: activeScope,
      }),
    })
  }

  return {
    handleCreateEnvironment,
    openEnvironmentCreate,
    saveGlobalSearchResult,
    startCreateEntry,
    startEditingEntry,
    toggleAllFilteredEntries,
    toggleVariableLock,
  }
}
