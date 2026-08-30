// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { enMessages } from '#/messages/en'
import type { VariablesReadModel } from '#/features/variables/read-model/variables-read-model'
import {
  VariablesStoreProvider,
  createVariablesStoreInitialState,
  useVariablesStore,
} from '#/features/variables/state/variables-store'
import { useVariablesPagePresenter } from './use-variables-page-presenter'

vi.mock('#/features/variables/mutations/variables-mutation-workflow', () => ({
  useVariablesMutationWorkflow: () => ({ execute: vi.fn() }),
}))

const readModel: VariablesReadModel = {
  refresh: vi.fn().mockResolvedValue(undefined),
  search: vi.fn().mockResolvedValue(undefined),
  show: vi.fn().mockResolvedValue(undefined),
  state: {
    activity: {
      isRefreshingEntries: false,
      isRefreshingEnvironments: false,
      isRefreshingRepositories: false,
    },
    entries: [
      {
        createdAt: '2026-08-28',
        name: 'API_URL',
        updatedAt: '2026-08-28',
        value: 'https://example.com',
      },
    ],
    environments: [],
    globalSearch: {
      error: null,
      isLoading: false,
      repository: '',
      results: [],
    },
    hasLoadedEntries: true,
    hasLoadedEnvironments: false,
    repositories: [
      {
        canManageVariables: true,
        isPrivate: false,
        name: 'secly',
        nameWithOwner: 'cheng/secly',
        ownerLogin: 'cheng',
        updatedAt: '2026-08-28',
        url: 'https://github.com/cheng/secly',
        visibility: 'public',
      },
    ],
    target: {
      environment: '',
      repository: 'cheng/secly',
      scope: 'repository-variables',
    },
  },
}

function PresenterProbe() {
  const presenter = useVariablesPagePresenter({
    isAuthenticated: true,
    locale: 'en',
    navigate: vi.fn().mockResolvedValue(undefined),
    readModel,
    search: { scope: 'repository-variables' },
    variablesMessages: enMessages.variables,
  })
  const isGlobalSearchDialogOpen = useVariablesStore(
    (state) => state.isGlobalSearchDialogOpen,
  )

  return (
    <div>
      <button onClick={presenter.onOpenGlobalSearch}>open search</button>
      <output>{isGlobalSearchDialogOpen ? 'open' : 'closed'}</output>
      <span>{presenter.scopeTitle}</span>
      <span data-testid="entries-props">
        {Object.keys(presenter.entriesPanel).length}
      </span>
      <span data-testid="target-props">
        {Object.keys(presenter.targetPanel).length}
      </span>
    </div>
  )
}

describe('useVariablesPagePresenter', () => {
  it('assembles semantic screen groups and owns UI store actions', () => {
    const initialState = createVariablesStoreInitialState({
      initialDataSnapshot: null,
      loaderData: {
        environmentSecrets: [],
        environmentSecretsKey: '',
        environmentVariables: [],
        environmentVariablesKey: '',
        environments: [],
        environmentsRepository: '',
        initialRepository: 'cheng/secly',
        repositories: readModel.state.repositories,
        repositorySecrets: [],
        repositorySecretsRepository: '',
        repositoryVariables: [
          {
            createdAt: '2026-08-28',
            name: 'API_URL',
            updatedAt: '2026-08-28',
            value: 'https://example.com',
          },
        ],
        repositoryVariablesRepository: 'cheng/secly',
        status: {
          activeAccount: null,
          authenticated: true,
          cliLoginCommand: 'secly login',
          ghInstalled: true,
          ghLoginCommand: 'gh auth login',
          installUrl: 'https://cli.github.com',
          issues: [],
          knownAccounts: [],
          statusCommand: 'gh auth status',
        },
      },
    })

    render(
      <VariablesStoreProvider initialState={initialState}>
        <PresenterProbe />
      </VariablesStoreProvider>,
    )

    expect(
      Number(screen.getByTestId('entries-props').textContent),
    ).toBeGreaterThan(0)
    expect(
      Number(screen.getByTestId('target-props').textContent),
    ).toBeGreaterThan(0)
    expect(
      screen.getByText(enMessages.variables.scopes.repositoryVariables.title),
    ).toBeTruthy()
    expect(screen.getByText('closed')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'open search' }))

    expect(screen.getByText('open')).toBeTruthy()
  })
})
