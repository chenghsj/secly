import { createFileRoute, useRouterState } from '@tanstack/react-router'
import { useRef } from 'react'
import { useAppPreferences } from '../components/app/app-settings-provider'
import { validateVariablesSearch } from '#/lib/variables-route-search'
import {
  getPendingVariablesMessages,
  getVariablesAuthIdentity,
  isEnvironmentScope,
} from '#/features/variables/models/variables-helpers'
import {
  VariablesRoutePendingScreen,
  VariablesRouteScreenContainer,
} from '#/features/variables/ui'
import {
  VariablesReadModelProvider,
  useVariablesReadModel,
} from '#/features/variables/read-model/variables-read-model'
import { loadVariablesReadBootstrap } from '#/features/variables/read-model/variables-read-bootstrap'
import { productionVariablesReadSource } from '#/features/variables/read-model/variables-read-source'
import { VariablesMutationWorkflowProvider } from '#/features/variables/mutations/variables-mutation-workflow'
import { productionVariablesMutationSource } from '#/features/variables/mutations/variables-mutation-source'
import { useVariablesPagePresenter } from '#/features/variables/models/use-variables-page-presenter'

export const Route = createFileRoute('/variables')({
  validateSearch: validateVariablesSearch,
  staleTime: Infinity,
  gcTime: Infinity,
  // Keep the route loader as bootstrap/auth refresh only. In-page
  // orchestration owns search-driven loading so scope/repository switches use
  // local loading states instead of remounting into the route pending UI.
  shouldReload: false,
  loader: async ({ location }) => {
    const search = validateVariablesSearch(
      location.search as Record<string, unknown>,
    )

    return loadVariablesReadBootstrap(search)
  },
  pendingComponent: VariablesRoutePending,
  wrapInSuspense: true,
  component: VariablesRouteComponent,
})

function VariablesRouteComponent() {
  const loaderData = Route.useLoaderData()
  const { status } = loaderData
  const authIdentity = getVariablesAuthIdentity(status)
  const didInvalidateRef = useRef(false)

  // Only show skeleton when the match is being re-run due to invalidation
  // (e.g. account switch). Search-param changes such as switching tab/scope
  // do not invalidate the match, so the skeleton does not flash on tab
  // switches.
  const isInvalidating = useRouterState({
    select: (state) =>
      state.matches.some(
        (match) => match.routeId === '/variables' && match.invalid === true,
      ),
  })

  if (isInvalidating) {
    didInvalidateRef.current = true
    return <VariablesRoutePending />
  }

  const allowSnapshotRestore = !didInvalidateRef.current

  didInvalidateRef.current = false

  return (
    <VariablesPage
      allowSnapshotRestore={allowSnapshotRestore}
      key={authIdentity}
    />
  )
}

function VariablesPage({
  allowSnapshotRestore,
}: {
  allowSnapshotRestore: boolean
}) {
  const loaderData = Route.useLoaderData()
  const { status } = loaderData
  const authIdentity = getVariablesAuthIdentity(status)
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { messages } = useAppPreferences()

  return (
    <VariablesReadModelProvider
      allowSnapshotRestore={allowSnapshotRestore}
      authIdentity={authIdentity}
      bootstrap={loaderData}
      messages={messages.variables}
      navigate={navigate}
      search={search}
      source={productionVariablesReadSource}
    >
      <VariablesMutationWorkflowProvider
        messages={messages.variables}
        source={productionVariablesMutationSource}
      >
        <VariablesPageContent />
      </VariablesMutationWorkflowProvider>
    </VariablesReadModelProvider>
  )
}

function VariablesPageContent() {
  const loaderData = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { locale, messages } = useAppPreferences()
  const readModel = useVariablesReadModel()
  const presenter = useVariablesPagePresenter({
    isAuthenticated: loaderData.status.authenticated,
    locale,
    navigate,
    readModel,
    search,
    variablesMessages: messages.variables,
  })

  return <VariablesRouteScreenContainer {...presenter} />
}
function VariablesRoutePending() {
  const messages = getPendingVariablesMessages()
  const search = Route.useSearch()
  const activeScope = search.scope ?? 'repository-variables'
  const showsEnvironmentTarget = isEnvironmentScope(activeScope)

  return (
    <VariablesRoutePendingScreen
      messages={messages}
      showsEnvironmentTarget={showsEnvironmentTarget}
    />
  )
}
