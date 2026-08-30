import { useEffect } from 'react'
import { toast } from 'sonner'
import type { SettingsScope } from '#/lib/variables-route-search'
import {
  createVariablesTarget,
  useVariablesMutationWorkflow,
} from '#/features/variables/mutations/variables-mutation-workflow'
import {
  buildPendingDeleteStateCopy,
  getTargetLabel,
  isEnvironmentScope,
} from '#/features/variables/models/variables-helpers'
import { useVariablesStore } from '#/features/variables/state/variables-store'
import { useShallow } from 'zustand/react/shallow'
import type {
  PendingDeleteState,
  VariablesMessages,
} from '#/features/variables/domain/variables-types'

type DeleteControllerSelection = {
  activeScope: SettingsScope
  hasSelectedEntries: boolean
  selectedEntryNames: string[]
  selectedEnvironment: string
  selectedRepository: string
}

type DeleteControllerState = {
  deleteConfirmationInputId: string
  deleteConfirmationValue: string
  isDeletingEntries: boolean
  isDeletingEnvironment: boolean
  pendingDelete: PendingDeleteState | null
}

type DeleteControllerDependencies = {
  variablesMessages: VariablesMessages
}

export function buildEntriesPendingDeleteRequest({
  activeScope,
  entryNames,
  selectedEnvironment,
  selectedRepository,
  variablesMessages,
}: {
  activeScope: SettingsScope
  entryNames: string[]
  selectedEnvironment: string
  selectedRepository: string
  variablesMessages: VariablesMessages
}) {
  if (!selectedRepository || entryNames.length === 0) {
    return {
      environmentSelectionError: null,
      pendingDelete: null,
    }
  }

  if (isEnvironmentScope(activeScope) && !selectedEnvironment) {
    return {
      environmentSelectionError:
        variablesMessages.validation.selectEnvironmentBeforeDeleting,
      pendingDelete: null,
    }
  }

  return {
    environmentSelectionError: null,
    pendingDelete: {
      entryNames,
      environmentName: selectedEnvironment,
      kind: 'entries' as const,
      repository: selectedRepository,
      scope: activeScope,
      targetLabel: getTargetLabel(
        selectedRepository,
        selectedEnvironment,
        activeScope,
      ),
    },
  }
}

export function buildEnvironmentPendingDeleteRequest({
  selectedEnvironment,
  selectedRepository,
  variablesMessages,
}: {
  selectedEnvironment: string
  selectedRepository: string
  variablesMessages: VariablesMessages
}) {
  if (!selectedRepository || !selectedEnvironment) {
    return {
      environmentSelectionError:
        variablesMessages.validation.selectEnvironmentBeforeDeleting,
      pendingDelete: null,
    }
  }

  return {
    environmentSelectionError: null,
    pendingDelete: {
      environmentName: selectedEnvironment,
      kind: 'environment' as const,
      repository: selectedRepository,
    },
  }
}

export function shouldClearPendingDeleteOnOpenChange({
  isDeleteConfirming,
  open,
}: {
  isDeleteConfirming: boolean
  open: boolean
}) {
  return !open && !isDeleteConfirming
}

export function useVariablesDeleteController({
  dependencies: { variablesMessages },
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
}: {
  dependencies: DeleteControllerDependencies
  selection: DeleteControllerSelection
  state: DeleteControllerState
}) {
  const { execute } = useVariablesMutationWorkflow()
  const store = useVariablesStore(
    useShallow((storeState) => ({
      setDeleteConfirmationValue: storeState.setDeleteConfirmationValue,
      setEnvironmentSelectionError: storeState.setEnvironmentSelectionError,
      setPendingDelete: storeState.setPendingDelete,
    })),
  )
  const isDeleteConfirming = isDeletingEntries || isDeletingEnvironment
  const { setDeleteConfirmationValue, setPendingDelete } = store

  const {
    pendingDeleteActionLabel,
    pendingDeleteConfirmationValue,
    pendingDeleteDescription,
    pendingDeleteEntryNames,
    pendingDeleteTitle,
  } = buildPendingDeleteStateCopy({
    pendingDelete,
    variablesMessages,
  })
  const requiresTypedDeleteConfirmation =
    pendingDeleteConfirmationValue !== null
  const isTypedDeleteConfirmationMatched =
    !requiresTypedDeleteConfirmation ||
    deleteConfirmationValue === pendingDeleteConfirmationValue

  function requestDeleteEntries(entryNames: string[]) {
    const { environmentSelectionError, pendingDelete: nextPendingDelete } =
      buildEntriesPendingDeleteRequest({
        activeScope,
        entryNames,
        selectedEnvironment,
        selectedRepository,
        variablesMessages,
      })

    if (!nextPendingDelete && !environmentSelectionError) {
      return
    }

    if (environmentSelectionError) {
      store.setEnvironmentSelectionError(environmentSelectionError)
      return
    }

    setPendingDelete(nextPendingDelete)
  }

  function requestDeleteSelectedEntries() {
    if (!hasSelectedEntries) {
      return
    }

    requestDeleteEntries(selectedEntryNames)
  }

  function requestDeleteEnvironment() {
    const { environmentSelectionError, pendingDelete: nextPendingDelete } =
      buildEnvironmentPendingDeleteRequest({
        selectedEnvironment,
        selectedRepository,
        variablesMessages,
      })

    if (environmentSelectionError) {
      store.setEnvironmentSelectionError(environmentSelectionError)
      return
    }

    setPendingDelete(nextPendingDelete)
  }

  async function confirmDeleteEntries(
    deleteRequest: Extract<PendingDeleteState, { kind: 'entries' }>,
  ) {
    await execute({
      kind: 'entries.delete',
      names: deleteRequest.entryNames,
      target: createVariablesTarget({
        environment: deleteRequest.environmentName,
        repository: deleteRequest.repository,
        scope: deleteRequest.scope,
      }),
      targetLabel: deleteRequest.targetLabel,
    })
  }

  async function confirmDeleteEnvironment(
    deleteRequest: Extract<PendingDeleteState, { kind: 'environment' }>,
  ) {
    await execute({
      kind: 'environment.delete',
      name: deleteRequest.environmentName,
      repository: deleteRequest.repository,
      scope: activeScope,
    })
  }

  async function handleConfirmDelete() {
    if (!pendingDelete) {
      return
    }

    if (pendingDelete.kind === 'entries') {
      await confirmDeleteEntries(pendingDelete)
      return
    }

    await confirmDeleteEnvironment(pendingDelete)
  }

  function handleCopyDeleteConfirmationValue() {
    if (!pendingDeleteConfirmationValue) {
      return
    }

    try {
      void navigator.clipboard
        .writeText(pendingDeleteConfirmationValue)
        .then(() =>
          toast.success(variablesMessages.deleteDialog.confirmationCopied),
        )
        .catch(() =>
          toast.error(variablesMessages.deleteDialog.confirmationCopyFailed),
        )
    } catch {
      toast.error(variablesMessages.deleteDialog.confirmationCopyFailed)
    }
  }

  useEffect(() => {
    setDeleteConfirmationValue('')
  }, [pendingDeleteConfirmationValue, setDeleteConfirmationValue])

  useEffect(() => {
    if (!requiresTypedDeleteConfirmation) {
      return
    }

    const frameId = window.requestAnimationFrame(() => {
      const target = document.getElementById(deleteConfirmationInputId)

      if (target instanceof HTMLInputElement) {
        target.focus()
        target.select()
      }
    })

    return () => {
      window.cancelAnimationFrame(frameId)
    }
  }, [deleteConfirmationInputId, requiresTypedDeleteConfirmation])

  return {
    deleteDialog: {
      actions: {
        onConfirm: () => {
          void handleConfirmDelete()
        },
        onConfirmationValueChange: setDeleteConfirmationValue,
        onCopyConfirmationValue: handleCopyDeleteConfirmationValue,
        onOpenChange: (open: boolean) => {
          if (
            shouldClearPendingDeleteOnOpenChange({
              isDeleteConfirming,
              open,
            })
          ) {
            setPendingDelete(null)
          }
        },
      },
      state: {
        deleteConfirmationInputId,
        deleteConfirmationValue,
        isDeleteConfirming,
        isTypedDeleteConfirmationMatched,
        pendingDelete,
        pendingDeleteActionLabel,
        pendingDeleteConfirmationValue: pendingDeleteConfirmationValue ?? '',
        pendingDeleteDescription,
        pendingDeleteEntryNames,
        pendingDeleteTitle,
        requiresTypedDeleteConfirmation,
      },
    },
    requestDeleteEntries,
    requestDeleteEnvironment,
    requestDeleteSelectedEntries,
  }
}
