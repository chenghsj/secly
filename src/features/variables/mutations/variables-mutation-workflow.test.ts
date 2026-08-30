import { describe, expect, it, vi } from 'vitest'
import { CLI_LOGIN_COMMAND } from '#/lib/product'
import { enMessages } from '#/messages/en'
import {
  createVariablesStore,
  createVariablesStoreInitialState,
} from '#/features/variables/state/variables-store'
import {
  createVariablesMutationWorkflow,
  createVariablesTarget,
} from './variables-mutation-workflow'
import type {
  VariablesMutationSource,
  VariablesTarget,
} from './variables-mutation-workflow'
import type { VariablesLoaderData } from '#/features/variables/domain/variables-types'

function createLoaderData(): VariablesLoaderData {
  return {
    environmentSecrets: [],
    environmentSecretsKey: '',
    environmentVariables: [],
    environmentVariablesKey: '',
    environments: [],
    environmentsRepository: '',
    initialRepository: 'cheng/secly',
    repositories: [],
    repositorySecrets: [],
    repositorySecretsRepository: '',
    repositoryVariables: [],
    repositoryVariablesRepository: '',
    status: {
      activeAccount: {
        active: true,
        gitProtocol: 'https',
        host: 'github.com',
        login: 'cheng',
        scopes: ['repo'],
        state: 'success',
        tokenSource: 'keyring',
      },
      authenticated: true,
      cliLoginCommand: CLI_LOGIN_COMMAND,
      ghInstalled: true,
      ghLoginCommand: 'gh auth login --web',
      installUrl: 'https://cli.github.com',
      issues: [],
      knownAccounts: [],
      statusCommand: 'gh auth status --json hosts',
    },
  }
}

function createHarness(overrides: Partial<VariablesMutationSource> = {}) {
  const vanillaStore = createVariablesStore(
    createVariablesStoreInitialState({
      initialDataSnapshot: null,
      loaderData: createLoaderData(),
    }),
  )
  const source: VariablesMutationSource = {
    createEnvironment: vi.fn(),
    deleteEntry: vi.fn(),
    deleteEnvironment: vi.fn(),
    saveEntry: vi.fn(),
    setLock: vi.fn(),
    ...overrides,
  }
  const feedback = {
    error: vi.fn(),
    success: vi.fn(),
  }
  const readModel = {
    activateCreatedEnvironment: vi.fn().mockResolvedValue(undefined),
    activateEnvironmentAfterDelete: vi.fn().mockResolvedValue(undefined),
    clearGlobalSearch: vi.fn(),
    refreshEntries: vi.fn().mockResolvedValue(undefined),
  }
  const workflow = createVariablesMutationWorkflow({
    feedback,
    messages: enMessages.variables,
    readModel,
    source,
    store: vanillaStore.getState(),
  })

  return { feedback, readModel, source, store: vanillaStore, workflow }
}

describe('createVariablesMutationWorkflow', () => {
  it('keeps a completed entry save successful when refresh fails', async () => {
    const harness = createHarness({
      saveEntry: vi.fn().mockResolvedValue({
        created: true,
        entry: { name: 'API_URL', updatedAt: '2026-08-28', value: 'new' },
      }),
    })
    harness.readModel.refreshEntries.mockRejectedValue(new Error('offline'))
    harness.store.getState().setIsEntryEditorOpen(true)

    const outcome = await harness.workflow.execute({
      kind: 'entry.save',
      name: 'API_URL',
      origin: { kind: 'entry-editor' },
      target: { repository: 'cheng/secly', scope: 'repository-variables' },
      value: 'new',
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(harness.store.getState().repositoryVariables[0]?.value).toBe('new')
    expect(harness.store.getState().isEntryEditorOpen).toBe(false)
    expect(harness.store.getState().isSaving).toBe(false)
    expect(harness.feedback.success).toHaveBeenCalledOnce()
    expect(harness.feedback.error).not.toHaveBeenCalled()
  })

  it('rejects a failed global-search save so the row can show an inline error', async () => {
    const failure = new Error('save failed')
    const harness = createHarness({
      saveEntry: vi.fn().mockRejectedValue(failure),
    })

    await expect(
      harness.workflow.execute({
        kind: 'entry.save',
        name: 'TOKEN',
        origin: { kind: 'global-search', resultId: 'result-1' },
        target: { repository: 'cheng/secly', scope: 'repository-secrets' },
        value: 'secret',
      }),
    ).rejects.toBe(failure)
    expect(harness.feedback.error).not.toHaveBeenCalled()
  })

  it('saves bulk entries sequentially and stops after the first failure', async () => {
    const calls: string[] = []
    const harness = createHarness({
      saveEntry: vi.fn(async ({ name }) => {
        calls.push(name)
        if (name === 'SECOND') throw new Error('denied')
        return { created: true, entry: { name, updatedAt: '2026-08-28' } }
      }),
    })

    const outcome = await harness.workflow.execute({
      entries: [
        { line: 1, name: 'FIRST', value: '1' },
        { line: 2, name: 'SECOND', value: '2' },
        { line: 3, name: 'THIRD', value: '3' },
      ],
      kind: 'entries.save-bulk',
      target: { repository: 'cheng/secly', scope: 'repository-variables' },
    })

    expect(calls).toEqual(['FIRST', 'SECOND'])
    expect(outcome).toEqual({ changed: 1, status: 'failed' })
    expect(harness.store.getState().isBulkSaving).toBe(false)
    expect(harness.feedback.error).toHaveBeenCalledOnce()
  })

  it('completes a bulk save and closes the editor after reconciliation', async () => {
    const harness = createHarness({
      saveEntry: vi.fn(async ({ name, value }) => ({
        created: true,
        entry: { name, updatedAt: '2026-08-28', value },
      })),
    })
    harness.store.getState().setIsEntryEditorOpen(true)

    const outcome = await harness.workflow.execute({
      entries: [
        { line: 1, name: 'FIRST', value: '1' },
        { line: 2, name: 'SECOND', value: '2' },
      ],
      kind: 'entries.save-bulk',
      target: { repository: 'cheng/secly', scope: 'repository-variables' },
    })

    expect(outcome).toEqual({ changed: 2, status: 'succeeded' })
    expect(
      harness.store.getState().repositoryVariables.map((entry) => entry.name),
    ).toEqual(['FIRST', 'SECOND'])
    expect(harness.store.getState().isEntryEditorOpen).toBe(false)
    expect(harness.feedback.success).toHaveBeenCalledOnce()
  })

  it('reconciles only entries deleted before a sequential failure', async () => {
    const harness = createHarness({
      deleteEntry: vi.fn(async ({ name }) => {
        if (name === 'SECOND') throw new Error('denied')
      }),
    })
    harness.store.getState().setRepositoryVariables([
      {
        createdAt: '2026-08-28',
        name: 'FIRST',
        updatedAt: '2026-08-28',
        value: '1',
      },
      {
        createdAt: '2026-08-28',
        name: 'SECOND',
        updatedAt: '2026-08-28',
        value: '2',
      },
      {
        createdAt: '2026-08-28',
        name: 'THIRD',
        updatedAt: '2026-08-28',
        value: '3',
      },
    ])
    harness.store.getState().setSelectedEntryNames(['FIRST', 'SECOND'])

    const outcome = await harness.workflow.execute({
      kind: 'entries.delete',
      names: ['FIRST', 'SECOND', 'THIRD'],
      target: { repository: 'cheng/secly', scope: 'repository-variables' },
      targetLabel: 'cheng/secly',
    })

    expect(outcome).toEqual({ changed: 1, status: 'failed' })
    expect(
      harness.store.getState().repositoryVariables.map((entry) => entry.name),
    ).toEqual(['SECOND', 'THIRD'])
    expect(harness.store.getState().selectedEntryNames).toEqual(['SECOND'])
    expect(harness.store.getState().isDeletingEntries).toBe(false)
  })

  it('completes entry deletion and clears table editing state', async () => {
    const harness = createHarness({
      deleteEntry: vi.fn().mockResolvedValue(undefined),
    })
    harness.store.getState().setRepositorySecrets([
      {
        name: 'FIRST',
        updatedAt: '2026-08-28',
        visibility: 'all',
      },
      {
        name: 'SECOND',
        updatedAt: '2026-08-28',
        visibility: 'all',
      },
    ])
    harness.store.getState().setSelectedEntryNames(['FIRST'])
    harness.store.getState().setIsTableEditing(true)

    const outcome = await harness.workflow.execute({
      kind: 'entries.delete',
      names: ['FIRST'],
      target: { repository: 'cheng/secly', scope: 'repository-secrets' },
      targetLabel: 'cheng/secly',
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(
      harness.store.getState().repositorySecrets.map((entry) => entry.name),
    ).toEqual(['SECOND'])
    expect(harness.store.getState().selectedEntryNames).toEqual([])
    expect(harness.store.getState().isTableEditing).toBe(false)
    expect(harness.feedback.success).toHaveBeenCalledOnce()
  })

  it.each([
    'repository-variables',
    'repository-secrets',
    'environment-variables',
    'environment-secrets',
  ] as const)('updates the correct %s lock target', async (scope) => {
    const target = createVariablesTarget({
      environment: 'production',
      repository: 'cheng/secly',
      scope,
    })
    const harness = createHarness({
      setLock: vi.fn().mockResolvedValue(undefined),
    })
    seedTarget(harness.store.getState(), target)

    const outcome = await harness.workflow.execute({
      kind: 'entry.set-lock',
      locked: true,
      name: 'TOKEN',
      target,
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(readTargetLock(harness.store.getState(), target)).toBe(true)
  })

  it('deletes the last environment and clears the URL selection', async () => {
    const harness = createHarness({
      deleteEnvironment: vi.fn().mockResolvedValue(undefined),
    })
    harness.store.getState().setEnvironments([
      {
        createdAt: '2026-08-28',
        htmlUrl: 'https://github.com/cheng/secly',
        name: 'production',
        protectionRulesCount: 0,
        secretCount: 0,
        updatedAt: '2026-08-28',
        variableCount: 0,
      },
    ])

    const outcome = await harness.workflow.execute({
      kind: 'environment.delete',
      name: 'production',
      repository: 'cheng/secly',
      scope: 'environment-variables',
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(harness.store.getState().environments).toEqual([])
    expect(
      harness.readModel.activateEnvironmentAfterDelete,
    ).toHaveBeenCalledWith({
      environments: [],
      repository: 'cheng/secly',
      scope: 'environment-variables',
    })
  })

  it('creates an environment, selects it, and loads its entries', async () => {
    const environment = {
      createdAt: '2026-08-28',
      htmlUrl: 'https://github.com/cheng/secly/settings/environments/preview',
      name: 'preview',
      protectionRulesCount: 0,
      secretCount: 0,
      updatedAt: '2026-08-28',
      variableCount: 0,
    }
    const harness = createHarness({
      createEnvironment: vi.fn().mockResolvedValue(environment),
    })

    const outcome = await harness.workflow.execute({
      kind: 'environment.create',
      name: 'preview',
      repository: 'cheng/secly',
      scope: 'environment-secrets',
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(harness.store.getState().environments).toEqual([environment])
    expect(harness.readModel.activateCreatedEnvironment).toHaveBeenCalledWith({
      environment: 'preview',
      repository: 'cheng/secly',
      scope: 'environment-secrets',
    })
    expect(harness.store.getState().isCreatingEnvironment).toBe(false)
  })

  it('keeps environment creation successful when activation fails', async () => {
    const harness = createHarness({
      createEnvironment: vi.fn().mockResolvedValue({
        createdAt: '2026-08-28',
        htmlUrl: 'https://github.com/cheng/secly/settings/environments/preview',
        name: 'preview',
        protectionRulesCount: 0,
        secretCount: 0,
        updatedAt: '2026-08-28',
        variableCount: 0,
      }),
    })
    harness.readModel.activateCreatedEnvironment.mockRejectedValue(
      new Error('navigation failed'),
    )

    const outcome = await harness.workflow.execute({
      kind: 'environment.create',
      name: 'preview',
      repository: 'cheng/secly',
      scope: 'environment-variables',
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(harness.feedback.success).toHaveBeenCalledOnce()
    expect(harness.feedback.error).not.toHaveBeenCalled()
    expect(harness.store.getState().isCreatingEnvironment).toBe(false)
  })

  it('clears pending delete when environment reconciliation fails after deletion', async () => {
    const harness = createHarness({
      deleteEnvironment: vi.fn().mockResolvedValue(undefined),
    })
    harness.readModel.activateEnvironmentAfterDelete.mockRejectedValue(
      new Error('reload failed'),
    )
    harness.store.getState().setPendingDelete({
      environmentName: 'production',
      kind: 'environment',
      repository: 'cheng/secly',
    })

    const outcome = await harness.workflow.execute({
      kind: 'environment.delete',
      name: 'production',
      repository: 'cheng/secly',
      scope: 'environment-secrets',
    })

    expect(outcome).toEqual({ changed: 1, status: 'succeeded' })
    expect(harness.store.getState().pendingDelete).toBeNull()
    expect(harness.feedback.success).toHaveBeenCalledOnce()
    expect(harness.feedback.error).not.toHaveBeenCalled()
    expect(harness.store.getState().isDeletingEnvironment).toBe(false)
  })
})

function seedTarget(
  store: ReturnType<
    typeof createVariablesStore
  >['getState'] extends () => infer T
    ? T
    : never,
  target: VariablesTarget,
) {
  switch (target.scope) {
    case 'repository-variables':
      store.setRepositoryVariables([
        {
          createdAt: '2026-08-28',
          isLocked: false,
          name: 'TOKEN',
          updatedAt: '2026-08-28',
          value: 'value',
        },
      ])
      return
    case 'repository-secrets':
      store.setRepositorySecrets([
        {
          isLocked: false,
          name: 'TOKEN',
          updatedAt: '2026-08-28',
          visibility: 'all',
        },
      ])
      return
    case 'environment-variables':
      store.setEnvironmentVariables([
        {
          createdAt: '2026-08-28',
          isLocked: false,
          name: 'TOKEN',
          updatedAt: '2026-08-28',
          value: 'value',
        },
      ])
      return
    case 'environment-secrets':
      store.setEnvironmentSecrets([
        {
          isLocked: false,
          name: 'TOKEN',
          updatedAt: '2026-08-28',
          visibility: 'all',
        },
      ])
  }
}

function readTargetLock(
  store: ReturnType<
    typeof createVariablesStore
  >['getState'] extends () => infer T
    ? T
    : never,
  target: VariablesTarget,
) {
  switch (target.scope) {
    case 'repository-variables':
      return store.repositoryVariables[0]?.isLocked
    case 'repository-secrets':
      return store.repositorySecrets[0]?.isLocked
    case 'environment-variables':
      return store.environmentVariables[0]?.isLocked
    case 'environment-secrets':
      return store.environmentSecrets[0]?.isLocked
  }
}
