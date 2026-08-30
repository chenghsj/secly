import { useMemo } from 'react'
import type { AppLocale } from '#/messages'
import type {
  VariablesEntrySortDirection,
  VariablesEntrySortField,
  VariablesSearch,
} from '#/lib/variables-route-search'
import { defaultVariablesEntrySort } from '#/lib/variables-route-search'
import type { VariablesMessages } from '#/features/variables/domain/variables-types'
import {
  getScopeConfig,
  isEnvironmentScope,
} from '#/features/variables/models/variables-helpers'
import {
  VariablesBulkEntryPanel,
  VariablesSingleEntryForm,
  createVariablesDeleteDialogProps,
  createVariablesEntriesPanelProps,
  createVariablesEntryEditorDialogProps,
  createVariablesEnvironmentCreateDialogProps,
  createVariablesFocusManagementProps,
  createVariablesGlobalSearchDialogProps,
  createVariablesTargetPanelProps,
} from '#/features/variables/ui'
import { useVariablesDeleteController } from '#/features/variables/controllers/use-variables-delete-controller'
import { useVariablesEntryEditorController } from '#/features/variables/controllers/use-variables-entry-editor-controller'
import { requestCloseEntryEditor as requestCloseVariablesEntryEditor } from '#/features/variables/domain/variables-entry-editor'
import type { VariablesReadModel } from '#/features/variables/read-model/variables-read-model'
import { useVariablesRouteNavigation } from '#/features/variables/controllers/use-variables-route-navigation'
import { useVariablesRouteActions } from '#/features/variables/controllers/use-variables-route-actions'
import {
  createSelectionState,
  filterGlobalResultsForRepository,
  filterSettingsEntries,
  sortFilteredEntries,
} from '#/features/variables/models/variables-page-derivations'
import { useVariablesRoutePageState } from '#/features/variables/models/use-variables-route-page-state'
import { useVariablesRouteStore } from '#/features/variables/state/use-variables-route-store'

type NavigateVariablesSearch = (options: {
  replace?: boolean
  resetScroll?: boolean
  search: (previous: VariablesSearch) => VariablesSearch
}) => Promise<void>

export function useVariablesPagePresenter({
  isAuthenticated,
  locale,
  navigate,
  readModel,
  search,
  variablesMessages,
}: {
  isAuthenticated: boolean
  locale: AppLocale
  navigate: NavigateVariablesSearch
  readModel: VariablesReadModel
  search: VariablesSearch
  variablesMessages: VariablesMessages
}) {
  const { editorActions, editorState, uiActions, uiState } =
    useVariablesRouteStore()
  const {
    bulkInput,
    bulkInputError,
    editingEntryName,
    entryEditorContext,
    environmentName,
    environmentNameError,
    isBulkSaving,
    isCreatingEnvironment,
    isEntryEditorOpen,
    isEnvironmentCreateOpen,
    isSaving,
    name,
    nameError,
    shouldRestoreGlobalSearchAfterEditorClose,
    value,
    valueError,
  } = editorState
  const {
    deleteConfirmationValue,
    environmentSelectionError,
    globalSearchQuery,
    isDeletingEntries,
    isDeletingEnvironment,
    isEnvironmentEditing,
    isGlobalSearchDialogOpen,
    isTableEditing,
    pendingDelete,
    repositoryError,
    selectedEntryNames,
  } = uiState
  const {
    closeEntryEditorImmediately,
    closeEnvironmentCreateImmediately,
    setEnvironmentName,
    setEnvironmentNameError,
  } = editorActions
  const {
    clearEnvironmentEditing,
    setGlobalSearchQuery,
    setIsEnvironmentEditing,
    setIsGlobalSearchDialogOpen,
    setIsTableEditing,
    toggleEntrySelection,
  } = uiActions
  const {
    activity: {
      isRefreshingEntries,
      isRefreshingEnvironments,
      isRefreshingRepositories,
    },
    entries: currentEntries,
    environments,
    globalSearch: {
      error: globalSearchError,
      isLoading: isGlobalSearchLoading,
      repository: globalSearchRepository,
      results: globalSearchResults,
    },
    hasLoadedEntries: hasLoadedCurrentEntries,
    hasLoadedEnvironments,
    repositories,
    target: {
      environment: selectedEnvironment,
      repository: selectedRepository,
      scope: activeScope,
    },
  } = readModel.state
  const searchQuery = search.query ?? ''
  const trimmedGlobalSearchQuery = globalSearchQuery.trim()
  const activeTab = search.tab ?? 'single'
  const scopeConfig = getScopeConfig(variablesMessages, activeScope)
  const entryEditorScope = entryEditorContext?.scope ?? activeScope
  const entryEditorRepository =
    entryEditorContext?.repository ?? selectedRepository
  const entryEditorEnvironment = isEnvironmentScope(entryEditorScope)
    ? (entryEditorContext?.environmentName ?? selectedEnvironment)
    : ''
  const entryEditorScopeConfig = getScopeConfig(
    variablesMessages,
    entryEditorScope,
  )
  const filteredEntries = useMemo(() => {
    return filterSettingsEntries({
      currentEntries,
      query: searchQuery,
    })
  }, [currentEntries, searchQuery])
  const filteredGlobalSearchResults = useMemo(() => {
    return filterGlobalResultsForRepository({
      globalSearchRepository,
      query: trimmedGlobalSearchQuery,
      results: globalSearchResults,
      selectedRepository,
    })
  }, [
    globalSearchRepository,
    globalSearchResults,
    selectedRepository,
    trimmedGlobalSearchQuery,
  ])
  const entryTableSort = search.sort ?? defaultVariablesEntrySort
  const [entrySortField, entrySortDirection] = entryTableSort.split(':') as [
    VariablesEntrySortField,
    VariablesEntrySortDirection,
  ]
  const entrySortCollator = useMemo(
    () => new Intl.Collator(locale, { numeric: true, sensitivity: 'base' }),
    [locale],
  )
  const sortedFilteredEntries = useMemo(
    () =>
      sortFilteredEntries({
        activeScope,
        collator: entrySortCollator,
        direction: entrySortDirection,
        entries: filteredEntries,
        field: entrySortField,
      }),
    [
      activeScope,
      entrySortCollator,
      entrySortDirection,
      entrySortField,
      filteredEntries,
    ],
  )
  const {
    allFilteredEntriesSelected,
    hasPartiallySelectedEntries,
    hasSelectedEntries,
    selectedEntryNameSet,
  } = useMemo(
    () =>
      createSelectionState({
        filteredEntries,
        selectedEntryNames,
      }),
    [filteredEntries, selectedEntryNames],
  )

  const {
    clearEntrySearch,
    setEntryEditorTab,
    setEntrySearchQuery,
    setEntrySort,
  } = useVariablesRouteNavigation({
    entrySortDirection,
    entrySortField,
    navigate,
  })

  const requestCloseEntryEditor = () => {
    requestCloseVariablesEntryEditor(
      { closeEntryEditorImmediately, setIsGlobalSearchDialogOpen },
      {
        isEntryEditorOpen,
        shouldRestoreGlobalSearchAfterEditorClose,
        trimmedGlobalSearchQuery,
      },
    )
  }
  const requestCloseEnvironmentCreate = () => {
    if (isEnvironmentCreateOpen) {
      closeEnvironmentCreateImmediately()
    }
  }
  const handleRepositoryChange = (repository: string) =>
    readModel.show({ repository, scope: activeScope })
  const handleScopeChange = (scope: typeof activeScope) =>
    readModel.show(
      isEnvironmentScope(scope)
        ? {
            environment: selectedEnvironment,
            repository: selectedRepository,
            scope,
          }
        : { repository: selectedRepository, scope },
    )
  const handleEnvironmentChange = (environment: string) =>
    readModel.show({
      environment,
      repository: selectedRepository,
      scope: isEnvironmentScope(activeScope)
        ? activeScope
        : 'environment-variables',
    })
  const handleScopePrefetch = (scope: typeof activeScope) =>
    readModel.show(
      isEnvironmentScope(scope)
        ? {
            environment: selectedEnvironment,
            repository: selectedRepository,
            scope,
          }
        : { repository: selectedRepository, scope },
      { mode: 'prefetch' },
    )
  const loadGlobalSearchForRepository = (repository: string) =>
    readModel.search(repository)
  const resetGlobalSearchData = () => {
    void readModel.search(null)
  }
  const refreshPageData = (_options: { forceRefresh: boolean }) =>
    readModel.refresh()

  const routeActionSelection = {
    activeScope,
    allFilteredEntriesSelected,
    editingEntryName,
    environmentName,
    filteredEntries,
    isGlobalSearchDialogOpen,
    selectedEnvironment,
    selectedRepository,
  }
  const {
    handleCreateEnvironment,
    openEnvironmentCreate,
    saveGlobalSearchResult,
    startCreateEntry,
    startEditingEntry,
    toggleAllFilteredEntries,
    toggleVariableLock,
  } = useVariablesRouteActions({
    selection: routeActionSelection,
    variablesMessages,
  })
  const {
    canMutateCurrentScope,
    ids: {
      bulkInputErrorId,
      bulkInputErrorListId,
      bulkInputId,
      deleteConfirmationInputId,
      entryNameErrorId,
      entryNameInputId,
      entryValueErrorId,
      entryValueInputId,
      environmentNameErrorId,
      environmentNameInputId,
      globalSearchInputId,
      searchInputId,
    },
    listEmptyDescription,
    listEmptyTitle,
    noMatchesTitle,
    status: {
      isEnvironmentActionDisabled,
      isListActionDisabled,
      isListLoading,
      isTargetRefreshing,
    },
  } = useVariablesRoutePageState({
    activeScope,
    hasLoadedEnvironments,
    hasLoadedCurrentEntries,
    isRefreshingEntries,
    isRefreshingEnvironments,
    isRefreshingRepositories,
    selectedEnvironment,
    selectedRepository,
    variablesMessages,
  })

  const valueColumnLabel = scopeConfig.valueColumnLabel

  const entryEditorControllerContext = {
    activeTab,
    currentEntries,
    editingEntryName,
    entryEditorEnvironment,
    entryEditorRepository,
    entryEditorScope,
    hasLoadedCurrentEntries,
    locale,
  }
  const entryEditorControllerDependencies = {
    variablesMessages,
  }
  const entryEditorControllerDraft = {
    bulkInput,
    name,
    value,
  }
  const {
    bulkApplyLabel,
    canMutateEntryEditorScope,
    duplicateSummary,
    entryEditorDescription,
    entryEditorNeedsEnvironmentSelection,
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
  } = useVariablesEntryEditorController({
    context: entryEditorControllerContext,
    dependencies: entryEditorControllerDependencies,
    draft: entryEditorControllerDraft,
  })
  const singleEntryForm = (
    <VariablesSingleEntryForm
      editingEntryName={editingEntryName}
      entryEditorScope={entryEditorScope}
      entryNameErrorId={entryNameErrorId}
      entryNameInputId={entryNameInputId}
      entryNameLabel={entryNameLabel}
      entryValueErrorId={entryValueErrorId}
      entryValueInputId={entryValueInputId}
      entryValueLabel={entryValueLabel}
      isSaving={isSaving}
      name={name}
      nameError={nameError}
      onNameChange={handleNameChange}
      onSubmit={handleSaveEntry}
      onValueChange={handleValueChange}
      value={value}
      valueError={valueError}
      valuePlaceholder={entryEditorScopeConfig.valuePlaceholder}
      variablesMessages={variablesMessages}
    />
  )
  const bulkEntryPanel = (
    <VariablesBulkEntryPanel
      bulkInput={bulkInput}
      bulkInputError={bulkInputError}
      bulkInputErrorId={bulkInputErrorId}
      bulkInputErrorListId={bulkInputErrorListId}
      bulkInputId={bulkInputId}
      duplicateSummary={duplicateSummary}
      isBulkSaving={isBulkSaving}
      onBulkInputChange={handleBulkInputChange}
      parsedBulkEntries={parsedBulk.entries}
      parsedBulkErrors={parsedBulkErrors}
      previewSummary={previewSummary}
      valuePlaceholder={entryEditorScopeConfig.bulkPlaceholder}
      variablesMessages={variablesMessages}
    />
  )
  const {
    deleteDialog,
    requestDeleteEntries,
    requestDeleteEnvironment,
    requestDeleteSelectedEntries,
  } = useVariablesDeleteController({
    dependencies: {
      variablesMessages,
    },
    selection: {
      activeScope,
      hasSelectedEntries,
      selectedEntryNames,
      selectedEnvironment,
      selectedRepository,
    },
    state: {
      deleteConfirmationInputId,
      deleteConfirmationValue,
      isDeletingEntries,
      isDeletingEnvironment,
      pendingDelete,
    },
  })

  const deleteDialogProps = createVariablesDeleteDialogProps({
    deleteDialog,
    variablesMessages,
  })

  const entriesPanelProps = createVariablesEntriesPanelProps({
    activeScope,
    allFilteredEntriesSelected,
    canMutateCurrentScope,
    clearEntrySearch,
    currentEntries,
    entrySortDirection,
    entrySortField,
    environments,
    hasLoadedEnvironments,
    handleScopeChange,
    handleScopePrefetch,
    filteredEntries,
    hasLoadedCurrentEntries,
    hasPartiallySelectedEntries,
    hasSelectedEntries,
    inputId: searchInputId,
    isListActionDisabled,
    isListLoading,
    isTableEditing,
    listEmptyDescription,
    listEmptyTitle,
    locale,
    noMatchesTitle,
    query: searchQuery,
    requestDeleteEntries,
    requestDeleteSelectedEntries,
    scopeConfig,
    selectedEntryNameSet,
    selectedEnvironment,
    selectedRepository,
    setEntrySearchQuery,
    setEntrySort,
    setIsTableEditing,
    sortedFilteredEntries,
    startCreateEntry,
    startEditingEntry,
    toggleAllFilteredEntries,
    toggleEntrySelection,
    toggleVariableLock,
    valueColumnLabel,
    variablesMessages,
  })

  const entryEditorDialogProps = createVariablesEntryEditorDialogProps({
    activeTab,
    bulkApplyLabel,
    bulkEntryPanel,
    canMutateEntryEditorScope,
    entryEditorDescription,
    entryEditorEnvironment,
    entryEditorNeedsEnvironmentSelection,
    entryEditorRepository,
    entryEditorScope,
    entryEditorTitle,
    handleApplyBulkEntries,
    isBulkEditorActive,
    isBulkSaving,
    isSaving,
    isSingleEntryEditor,
    open: isEntryEditorOpen,
    parsedBulkEntryCount: parsedBulk.entries.length,
    parsedBulkErrorCount: parsedBulkErrors.length,
    requestCloseEntryEditor,
    saveActionLabel,
    setEntryEditorTab,
    singleEntryForm,
    variablesMessages,
  })

  const environmentCreateDialogProps =
    createVariablesEnvironmentCreateDialogProps({
      environmentName,
      environmentNameError,
      environmentNameErrorId,
      environmentNameInputId,
      handleCreateEnvironment,
      isCreatingEnvironment,
      isEnvironmentCreateOpen,
      requestCloseEnvironmentCreate,
      selectedRepository,
      setEnvironmentName,
      setEnvironmentNameError,
      variablesMessages,
    })

  const focusManagementProps = createVariablesFocusManagementProps({
    bulkInputId,
    entryEditorNeedsEnvironmentSelection,
    entryEditorRepository,
    entryNameInputId,
    entryValueInputId,
    globalSearchInputId,
    isBulkEditorActive,
    isEntryEditorOpen,
    isGlobalSearchDialogOpen,
    isSingleEntryEditor,
  })

  const globalSearchDialogProps = createVariablesGlobalSearchDialogProps({
    filteredResults: filteredGlobalSearchResults,
    globalSearchError,
    globalSearchInputId,
    globalSearchQuery,
    isGlobalSearchDialogOpen,
    isGlobalSearchLoading,
    loadGlobalSearchForRepository,
    locale,
    resetGlobalSearchData,
    saveGlobalSearchResult,
    selectedRepository,
    setGlobalSearchQuery,
    setIsGlobalSearchDialogOpen,
    trimmedGlobalSearchQuery,
    variablesMessages,
  })

  const targetPanelProps = createVariablesTargetPanelProps({
    activeScope,
    clearEnvironmentEditing,
    environmentSelectionError,
    environments,
    handleEnvironmentChange,
    handleRepositoryChange,
    handleScopeChange,
    handleScopePrefetch,
    isDeletingEnvironment,
    isEnvironmentActionDisabled,
    isEnvironmentEditing,
    isRefreshingEnvironments,
    isRefreshingRepositories,
    isTargetRefreshing,
    openEnvironmentCreate,
    refreshPageData,
    repositories,
    repositoryError,
    requestDeleteEnvironment,
    selectedEnvironment,
    selectedRepository,
    setIsEnvironmentEditing,
    variablesMessages,
  })

  return {
    deleteDialog: deleteDialogProps,
    entriesPanel: entriesPanelProps,
    entryEditorDialog: entryEditorDialogProps,
    environmentCreateDialog: environmentCreateDialogProps,
    focusManagement: focusManagementProps,
    globalSearchDialog: globalSearchDialogProps,
    isAuthenticated,
    isGlobalSearchDialogOpen,
    onOpenGlobalSearch: () => setIsGlobalSearchDialogOpen(true),
    scopeTitle: scopeConfig.title,
    targetPanel: targetPanelProps,
    variablesMessages,
  }
}
