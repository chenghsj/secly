import { useMemo } from 'react'
import type { FormEvent } from 'react'
import type { AppLocale } from '#/messages'
import type { EditorTab, SettingsScope } from '#/lib/variables-route-search'
import {
  createVariablesTarget,
  useVariablesMutationWorkflow,
} from '#/features/variables/mutations/variables-mutation-workflow'
import {
  formatMessage,
  getBulkPreviewSummary,
  getCountLabel,
  getEditorTabState,
  getScopeConfig,
  getSingleEntryFormLabels,
  isEnvironmentScope,
  isSecretScope,
  parseBulkVariables,
} from '#/features/variables/models/variables-helpers'
import { useVariablesStore } from '#/features/variables/state/variables-store'
import { useShallow } from 'zustand/react/shallow'
import type {
  SettingsEntry,
  VariablesMessages,
} from '#/features/variables/domain/variables-types'

type EntryEditorContext = {
  activeTab: EditorTab
  currentEntries: SettingsEntry[]
  editingEntryName: string | null
  entryEditorEnvironment: string
  entryEditorRepository: string
  entryEditorScope: SettingsScope
  hasLoadedCurrentEntries: boolean
  locale: AppLocale
}

type EntryEditorDraft = {
  bulkInput: string
  name: string
  value: string
}

type EntryEditorDependencies = {
  variablesMessages: VariablesMessages
}

export function useVariablesEntryEditorController({
  context: {
    activeTab,
    currentEntries,
    editingEntryName,
    entryEditorEnvironment,
    entryEditorRepository,
    entryEditorScope,
    hasLoadedCurrentEntries,
    locale,
  },
  draft: { bulkInput, name, value },
  dependencies: { variablesMessages },
}: {
  context: EntryEditorContext
  dependencies: EntryEditorDependencies
  draft: EntryEditorDraft
}) {
  const { execute } = useVariablesMutationWorkflow()
  const store = useVariablesStore(
    useShallow((state) => ({
      setBulkInput: state.setBulkInput,
      setBulkInputError: state.setBulkInputError,
      setEnvironmentSelectionError: state.setEnvironmentSelectionError,
      setName: state.setName,
      setNameError: state.setNameError,
      setRepositoryError: state.setRepositoryError,
      setValue: state.setValue,
      setValueError: state.setValueError,
    })),
  )
  const entryEditorScopeConfig = getScopeConfig(
    variablesMessages,
    entryEditorScope,
  )
  const parsedBulk = useMemo(
    () => parseBulkVariables(bulkInput, variablesMessages),
    [bulkInput, variablesMessages],
  )
  const parsedBulkErrors = useMemo(() => {
    if (!isSecretScope(entryEditorScope)) {
      return parsedBulk.errors
    }

    return [
      ...parsedBulk.errors,
      ...parsedBulk.entries
        .filter((entry) => !entry.value)
        .map((entry) =>
          formatMessage(variablesMessages.validation.bulkSecretValueRequired, {
            line: entry.line,
            name: entry.name,
          }),
        ),
    ]
  }, [entryEditorScope, parsedBulk, variablesMessages])
  const currentEntryNameSet = useMemo(
    () => new Set(currentEntries.map((entry) => entry.name)),
    [currentEntries],
  )
  const bulkExistingEntryCount = useMemo(
    () =>
      parsedBulk.entries.filter((entry) => currentEntryNameSet.has(entry.name))
        .length,
    [currentEntryNameSet, parsedBulk.entries],
  )
  const bulkNewEntryCount = parsedBulk.entries.length - bulkExistingEntryCount
  const { isBulkEditorActive, isSingleEntryEditor } = getEditorTabState({
    activeTab,
    editingEntryName,
  })
  const { entryEditorTitle, entryNameLabel, entryValueLabel } =
    getSingleEntryFormLabels({
      entryEditorScope,
      entryEditorScopeConfig,
      locale,
      variablesMessages,
    })
  const { duplicateSummary, previewSummary } = getBulkPreviewSummary({
    entryEditorScopeConfig,
    parsedBulk,
    variablesMessages,
  })
  const entryEditorDescription = isSingleEntryEditor
    ? formatMessage(entryEditorScopeConfig.editingDescription, {
        name: editingEntryName ?? '',
      })
    : entryEditorScopeConfig.editorDescription
  const saveActionLabel = editingEntryName
    ? variablesMessages.actions.update
    : variablesMessages.actions.add
  const bulkActionTemplate = !hasLoadedCurrentEntries
    ? variablesMessages.actions.upsertBulk
    : bulkExistingEntryCount === 0
      ? variablesMessages.actions.createBulk
      : bulkNewEntryCount === 0
        ? variablesMessages.actions.updateBulk
        : variablesMessages.actions.upsertBulk
  const bulkApplyLabel = formatMessage(bulkActionTemplate, {
    count: parsedBulk.entries.length,
    entries: getCountLabel(
      parsedBulk.entries.length,
      entryEditorScopeConfig.entryLabel,
      entryEditorScopeConfig.entryPluralLabel,
    ),
  })
  const canMutateEntryEditorScope =
    Boolean(entryEditorRepository) &&
    (!isEnvironmentScope(entryEditorScope) || Boolean(entryEditorEnvironment))
  const entryEditorNeedsEnvironmentSelection =
    isEnvironmentScope(entryEditorScope) && !entryEditorEnvironment

  function handleNameChange(nextValue: string) {
    store.setNameError(null)
    store.setName(nextValue)
  }

  function handleValueChange(nextValue: string) {
    store.setValueError(null)
    store.setValue(nextValue)
  }

  function handleBulkInputChange(nextValue: string) {
    store.setBulkInputError(null)
    store.setBulkInput(nextValue)
  }

  async function handleSaveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    store.setRepositoryError(null)
    store.setEnvironmentSelectionError(null)
    store.setNameError(null)
    store.setValueError(null)

    if (!entryEditorRepository) {
      store.setRepositoryError(
        formatMessage(
          variablesMessages.validation.selectRepositoryBeforeSaving,
          {
            entry: entryEditorScopeConfig.entryLabel,
          },
        ),
      )
      return
    }

    if (isEnvironmentScope(entryEditorScope) && !entryEditorEnvironment) {
      store.setEnvironmentSelectionError(
        variablesMessages.validation.selectEnvironmentBeforeSaving,
      )
      return
    }

    if (!name.trim()) {
      store.setNameError(
        formatMessage(variablesMessages.validation.entryNameRequired, {
          entryTitle: entryEditorScopeConfig.entryTitle,
        }),
      )
      return
    }

    if (isSecretScope(entryEditorScope) && !value.trim()) {
      store.setValueError(variablesMessages.validation.secretValueRequired)
      return
    }

    await execute({
      kind: 'entry.save',
      name: name.trim(),
      origin: { kind: 'entry-editor' },
      target: createVariablesTarget({
        environment: entryEditorEnvironment,
        repository: entryEditorRepository,
        scope: entryEditorScope,
      }),
      value,
    })
  }

  async function handleApplyBulkEntries() {
    store.setRepositoryError(null)
    store.setEnvironmentSelectionError(null)
    store.setBulkInputError(null)

    if (!entryEditorRepository) {
      store.setRepositoryError(
        formatMessage(variablesMessages.validation.selectRepositoryBeforeBulk, {
          entry: entryEditorScopeConfig.entryLabel,
        }),
      )
      return
    }

    if (isEnvironmentScope(entryEditorScope) && !entryEditorEnvironment) {
      store.setEnvironmentSelectionError(
        variablesMessages.validation.selectEnvironmentBeforeApplying,
      )
      return
    }

    if (!bulkInput.trim()) {
      store.setBulkInputError(variablesMessages.validation.bulkInputRequired)
      return
    }

    if (parsedBulkErrors.length > 0) {
      store.setBulkInputError(variablesMessages.validation.invalidLines)
      return
    }

    await execute({
      entries: parsedBulk.entries,
      kind: 'entries.save-bulk',
      target: createVariablesTarget({
        environment: entryEditorEnvironment,
        repository: entryEditorRepository,
        scope: entryEditorScope,
      }),
    })
  }

  return {
    bulkApplyLabel,
    canMutateEntryEditorScope,
    duplicateSummary,
    entryEditorDescription,
    entryEditorNeedsEnvironmentSelection,
    entryEditorScopeConfig,
    entryEditorTitle,
    entryNameLabel,
    entryValueLabel,
    handleApplyBulkEntries,
    handleBulkInputChange,
    handleNameChange,
    handleSaveEntry,
    handleValueChange,
    isBulkEditorActive,
    isSingleEntryEditor,
    parsedBulk,
    parsedBulkErrors,
    previewSummary,
    saveActionLabel,
  }
}
