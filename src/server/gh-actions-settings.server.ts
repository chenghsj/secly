import { z } from 'zod'
import type { GhAuthStatus } from './gh-auth.server'
import { getGhAuthStatus } from './gh-auth.server'
import type { ExecRunner, GhReadOptions } from './gh-read.server'
import { assertGhReady, execGh, readGhList } from './gh-read.server'
import { mergeLocksAndGarbageCollect } from './db/lock-utils'

const SECRET_READ_BACK_MAX_ATTEMPTS = 5
const SECRET_READ_BACK_RETRY_DELAY_MS = 200
const VARIABLE_READ_BACK_MAX_ATTEMPTS = 5
const VARIABLE_READ_BACK_RETRY_DELAY_MS = 200

const actionsSecretSchema = z.object({
  name: z.string(),
  updatedAt: z.string(),
  visibility: z.string().nullable().optional(),
})

const actionsVariableSchema = z.object({
  createdAt: z.string(),
  name: z.string(),
  updatedAt: z.string(),
  value: z.string(),
})

const environmentSchema = z.object({
  created_at: z.string(),
  html_url: z.string().url(),
  name: z.string(),
  protection_rules: z.array(z.object({ type: z.string() })).optional(),
  updated_at: z.string(),
})

const environmentsPagesSchema = z.array(
  z.object({
    environments: z.array(environmentSchema),
  }),
)

type ExecError = Error & {
  code?: number | string
  stderr?: string
  stdout?: string
}

export type GhActionsSecret = {
  name: string
  updatedAt: string
  visibility: string | null
  isLocked?: boolean
}

export type GhActionsVariable = {
  createdAt: string
  name: string
  updatedAt: string
  value: string
  isLocked?: boolean
}

export type GhEnvironmentSummary = {
  createdAt: string
  htmlUrl: string
  name: string
  protectionRulesCount: number
  /** Null until the environment's secrets have been listed. */
  secretCount: number | null
  updatedAt: string
  /** Null until the environment's variables have been listed. */
  variableCount: number | null
}

export type GhEnvironmentSecrets = {
  environmentName: string
  secrets: GhActionsSecret[]
}

export type GhEnvironmentVariables = {
  environmentName: string
  variables: GhActionsVariable[]
}

export type UpsertActionsSecretResult = {
  created: boolean
  secret: GhActionsSecret
}

export type UpsertActionsVariableResult = {
  created: boolean
  variable: GhActionsVariable
}

function buildGhApiArgs(...args: string[]) {
  return ['api', '--header', 'Accept: application/vnd.github+json', ...args]
}

function getErrorText(error: unknown) {
  if (!(error instanceof Error)) {
    return 'Unknown GitHub CLI error.'
  }

  const execError = error as ExecError

  return [execError.message, execError.stderr, execError.stdout]
    .filter((value): value is string => Boolean(value?.trim()))
    .join('\n')
}

function isNotFoundError(error: unknown) {
  return /404|not found/i.test(getErrorText(error))
}

function parseRepository(repository: string) {
  const normalized = repository.trim()

  if (!/^[^/\s]+\/[^/\s]+$/.test(normalized)) {
    throw new Error('Repository must use the owner/repo format.')
  }

  const [owner, repo] = normalized.split('/')

  return {
    owner,
    repo,
    repository: normalized,
  }
}

function normalizeEnvironmentName(environmentName: string) {
  const normalized = environmentName.trim()

  if (!normalized) {
    throw new Error('Environment name is required.')
  }

  return normalized
}

function normalizeEntryName(name: string, label: 'Secret' | 'Variable') {
  const normalized = name.trim()

  if (!normalized) {
    throw new Error(`${label} name is required.`)
  }

  return normalized
}

function buildEnvironmentBasePath(repository: string) {
  const { owner, repo } = parseRepository(repository)

  return `/repos/${owner}/${repo}/environments`
}

function buildEnvironmentPath(repository: string, environmentName: string) {
  return `${buildEnvironmentBasePath(repository)}/${encodeURIComponent(environmentName)}`
}

function buildEnvironmentManagementAccessError(repository: string) {
  return new Error(
    `GitHub could not manage environments for ${repository}. Creating and deleting environments requires repository owner or admin access, and private repositories may also require a compatible GitHub plan.`,
  )
}

function buildGhVariableListArgs(repository: string, environmentName?: string) {
  return [
    'variable',
    'list',
    '--repo',
    repository,
    '--json',
    'name,value,createdAt,updatedAt',
    ...(environmentName ? ['--env', environmentName] : []),
  ]
}

function buildGhVariableSetArgs(
  repository: string,
  name: string,
  value: string,
  environmentName?: string,
) {
  return [
    'variable',
    'set',
    name,
    '--repo',
    repository,
    '--body',
    value,
    ...(environmentName ? ['--env', environmentName] : []),
  ]
}

function buildGhVariableDeleteArgs(
  repository: string,
  name: string,
  environmentName?: string,
) {
  return [
    'variable',
    'delete',
    name,
    '--repo',
    repository,
    ...(environmentName ? ['--env', environmentName] : []),
  ]
}

function buildGhSecretListArgs(repository: string, environmentName?: string) {
  return [
    'secret',
    'list',
    '--repo',
    repository,
    '--json',
    'name,updatedAt,visibility',
    ...(environmentName ? ['--env', environmentName] : []),
  ]
}

function buildGhSecretSetArgs(
  repository: string,
  name: string,
  value: string,
  environmentName?: string,
) {
  return [
    'secret',
    'set',
    name,
    '--repo',
    repository,
    '--body',
    value,
    ...(environmentName ? ['--env', environmentName] : []),
  ]
}

function buildGhSecretDeleteArgs(
  repository: string,
  name: string,
  environmentName?: string,
) {
  return [
    'secret',
    'delete',
    name,
    '--repo',
    repository,
    ...(environmentName ? ['--env', environmentName] : []),
  ]
}

function mapEnvironment(
  environment: z.infer<typeof environmentSchema>,
  entryCount: number | null,
): GhEnvironmentSummary {
  return {
    createdAt: environment.created_at,
    htmlUrl: environment.html_url,
    name: environment.name,
    protectionRulesCount: environment.protection_rules?.length ?? 0,
    secretCount: entryCount,
    updatedAt: environment.updated_at,
    variableCount: entryCount,
  }
}

function mapSecret(
  secret: z.infer<typeof actionsSecretSchema>,
): GhActionsSecret {
  return {
    name: secret.name,
    updatedAt: secret.updatedAt,
    visibility: secret.visibility ?? null,
  }
}

function mapVariable(
  variable: z.infer<typeof actionsVariableSchema>,
): GhActionsVariable {
  return {
    createdAt: variable.createdAt,
    name: variable.name,
    updatedAt: variable.updatedAt,
    value: variable.value,
  }
}

function delay(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function buildFallbackSecretMetadata(
  secretName: string,
  existing: GhActionsSecret | undefined,
): GhActionsSecret {
  return {
    name: secretName,
    updatedAt: new Date().toISOString(),
    visibility: existing?.visibility ?? null,
  }
}

function buildFallbackVariableMetadata(
  variableName: string,
  value: string,
  existing: GhActionsVariable | undefined,
): GhActionsVariable {
  const timestamp = new Date().toISOString()

  return {
    createdAt: existing?.createdAt ?? timestamp,
    name: variableName,
    updatedAt: timestamp,
    value,
  }
}

async function listSecretsInternal(
  repository: string,
  execRunner: ExecRunner,
  environmentName?: string,
): Promise<GhActionsSecret[]> {
  const { stdout } = await execRunner(
    'gh',
    buildGhSecretListArgs(repository, environmentName),
  )

  return z
    .array(actionsSecretSchema)
    .parse(JSON.parse(stdout))
    .map(mapSecret)
    .sort((left, right) => left.name.localeCompare(right.name))
}

async function listVariablesInternal(
  repository: string,
  execRunner: ExecRunner,
  environmentName?: string,
): Promise<GhActionsVariable[]> {
  const { stdout } = await execRunner(
    'gh',
    buildGhVariableListArgs(repository, environmentName),
  )

  return z
    .array(actionsVariableSchema)
    .parse(JSON.parse(stdout))
    .map(mapVariable)
    .sort((left, right) => left.name.localeCompare(right.name))
}

async function readBackSecretMetadata(
  repository: string,
  secretName: string,
  execRunner: ExecRunner,
  environmentName?: string,
): Promise<GhActionsSecret | null> {
  for (let attempt = 0; attempt < SECRET_READ_BACK_MAX_ATTEMPTS; attempt += 1) {
    const secrets = await listSecretsInternal(
      repository,
      execRunner,
      environmentName,
    )
    const secret = secrets.find((item) => item.name === secretName)

    if (secret) {
      return secret
    }

    if (attempt < SECRET_READ_BACK_MAX_ATTEMPTS - 1) {
      await delay(SECRET_READ_BACK_RETRY_DELAY_MS)
    }
  }

  return null
}

async function readBackVariableMetadata(
  repository: string,
  variableName: string,
  execRunner: ExecRunner,
  environmentName?: string,
): Promise<GhActionsVariable | null> {
  for (
    let attempt = 0;
    attempt < VARIABLE_READ_BACK_MAX_ATTEMPTS;
    attempt += 1
  ) {
    const variables = await listVariablesInternal(
      repository,
      execRunner,
      environmentName,
    )
    const variable = variables.find((item) => item.name === variableName)

    if (variable) {
      return variable
    }

    if (attempt < VARIABLE_READ_BACK_MAX_ATTEMPTS - 1) {
      await delay(VARIABLE_READ_BACK_RETRY_DELAY_MS)
    }
  }

  return null
}

async function getEnvironmentInternal(
  repository: string,
  environmentName: string,
  execRunner: ExecRunner,
): Promise<GhEnvironmentSummary | null> {
  try {
    const { stdout } = await execRunner(
      'gh',
      buildGhApiArgs(
        '--method',
        'GET',
        buildEnvironmentPath(repository, environmentName),
      ),
    )

    // Only used while creating an environment, which starts out empty.
    return mapEnvironment(environmentSchema.parse(JSON.parse(stdout)), 0)
  } catch (error) {
    if (isNotFoundError(error)) {
      return null
    }

    throw error
  }
}

export async function listRepositorySecrets(
  repository: string,
  options?: GhReadOptions,
): Promise<GhActionsSecret[]> {
  return readGhList({
    options,
    read: async (execRunner) => {
      parseRepository(repository)

      return listSecretsInternal(repository, execRunner)
    },
    finish: (secrets) =>
      mergeLocksAndGarbageCollect(secrets, {
        repository,
        scope: 'repository-secrets',
      }),
  })
}

export async function upsertRepositorySecret(
  repository: string,
  name: string,
  value: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<UpsertActionsSecretResult> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  const secretName = normalizeEntryName(name, 'Secret')
  const existingSecrets = await listSecretsInternal(repository, execRunner)
  const existing = existingSecrets.find((secret) => secret.name === secretName)

  await execRunner('gh', buildGhSecretSetArgs(repository, secretName, value))

  const secret =
    (await readBackSecretMetadata(repository, secretName, execRunner)) ??
    buildFallbackSecretMetadata(secretName, existing)

  return {
    created: !existing,
    secret,
  }
}

export async function deleteRepositorySecret(
  repository: string,
  name: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<void> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  const secretName = normalizeEntryName(name, 'Secret')
  await execRunner('gh', buildGhSecretDeleteArgs(repository, secretName))
}

/** Entry counts are null: counting takes two more requests per environment. */
export async function listRepositoryEnvironments(
  repository: string,
  options?: GhReadOptions,
): Promise<GhEnvironmentSummary[]> {
  return readGhList({
    options,
    read: async (execRunner) => {
      const { stdout } = await execRunner(
        'gh',
        buildGhApiArgs(
          '--method',
          'GET',
          '--paginate',
          '--slurp',
          `${buildEnvironmentBasePath(repository)}?per_page=100`,
        ),
      )

      return environmentsPagesSchema
        .parse(JSON.parse(stdout))
        .flatMap((page) => page.environments)
    },
    finish: (environments) =>
      environments
        .map((environment) => mapEnvironment(environment, null))
        .sort((left, right) => left.name.localeCompare(right.name)),
  })
}

export async function createRepositoryEnvironment(
  repository: string,
  environmentName: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<GhEnvironmentSummary> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  const normalizedEnvironmentName = normalizeEnvironmentName(environmentName)
  const existing = await getEnvironmentInternal(
    repository,
    normalizedEnvironmentName,
    execRunner,
  )

  if (existing) {
    throw new Error(
      `${normalizedEnvironmentName} already exists in ${repository}.`,
    )
  }

  try {
    await execRunner(
      'gh',
      buildGhApiArgs(
        '--method',
        'PUT',
        buildEnvironmentPath(repository, normalizedEnvironmentName),
      ),
    )
  } catch (error) {
    if (isNotFoundError(error)) {
      throw buildEnvironmentManagementAccessError(repository)
    }

    throw error
  }

  const environment = await getEnvironmentInternal(
    repository,
    normalizedEnvironmentName,
    execRunner,
  )

  if (!environment) {
    throw new Error(
      `GitHub CLI reported success, but ${normalizedEnvironmentName} could not be read back.`,
    )
  }

  return environment
}

export async function deleteRepositoryEnvironment(
  repository: string,
  environmentName: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<void> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  const normalizedEnvironmentName = normalizeEnvironmentName(environmentName)

  try {
    await execRunner(
      'gh',
      buildGhApiArgs(
        '--method',
        'DELETE',
        buildEnvironmentPath(repository, normalizedEnvironmentName),
      ),
    )
  } catch (error) {
    if (isNotFoundError(error)) {
      throw buildEnvironmentManagementAccessError(repository)
    }

    throw error
  }
}

export async function listEnvironmentVariables(
  repository: string,
  environmentName: string,
  options?: GhReadOptions,
): Promise<GhActionsVariable[]> {
  const environments = await listVariablesByEnvironment(
    repository,
    [environmentName],
    options,
  )

  return environments[0]?.variables ?? []
}

export async function listVariablesByEnvironment(
  repository: string,
  environmentNames: string[],
  options?: GhReadOptions,
): Promise<GhEnvironmentVariables[]> {
  return readGhList({
    options,
    read: async (execRunner) => {
      parseRepository(repository)

      return Promise.all(
        environmentNames
          .map(normalizeEnvironmentName)
          .map(async (environmentName) => ({
            environmentName,
            variables: await listVariablesInternal(
              repository,
              execRunner,
              environmentName,
            ),
          })),
      )
    },
    finish: (environments) =>
      environments.map(({ environmentName, variables }) => ({
        environmentName,
        variables: mergeLocksAndGarbageCollect(variables, {
          repository,
          scope: 'environment-variables',
          environmentName,
        }),
      })),
  })
}

export async function upsertEnvironmentVariable(
  repository: string,
  environmentName: string,
  name: string,
  value: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<UpsertActionsVariableResult> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  const normalizedEnvironmentName = normalizeEnvironmentName(environmentName)
  const variableName = normalizeEntryName(name, 'Variable')
  const existingVariables = await listVariablesInternal(
    repository,
    execRunner,
    normalizedEnvironmentName,
  )
  const existing = existingVariables.find(
    (variable) => variable.name === variableName,
  )

  await execRunner(
    'gh',
    buildGhVariableSetArgs(
      repository,
      variableName,
      value,
      normalizedEnvironmentName,
    ),
  )

  const variable =
    (await readBackVariableMetadata(
      repository,
      variableName,
      execRunner,
      normalizedEnvironmentName,
    )) ?? buildFallbackVariableMetadata(variableName, value, existing)

  return {
    created: !existing,
    variable,
  }
}

export async function deleteEnvironmentVariable(
  repository: string,
  environmentName: string,
  name: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<void> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  await execRunner(
    'gh',
    buildGhVariableDeleteArgs(
      repository,
      normalizeEntryName(name, 'Variable'),
      normalizeEnvironmentName(environmentName),
    ),
  )
}

export async function listEnvironmentSecrets(
  repository: string,
  environmentName: string,
  options?: GhReadOptions,
): Promise<GhActionsSecret[]> {
  const environments = await listSecretsByEnvironment(
    repository,
    [environmentName],
    options,
  )

  return environments[0]?.secrets ?? []
}

export async function listSecretsByEnvironment(
  repository: string,
  environmentNames: string[],
  options?: GhReadOptions,
): Promise<GhEnvironmentSecrets[]> {
  return readGhList({
    options,
    read: async (execRunner) => {
      parseRepository(repository)

      return Promise.all(
        environmentNames
          .map(normalizeEnvironmentName)
          .map(async (environmentName) => ({
            environmentName,
            secrets: await listSecretsInternal(
              repository,
              execRunner,
              environmentName,
            ),
          })),
      )
    },
    finish: (environments) =>
      environments.map(({ environmentName, secrets }) => ({
        environmentName,
        secrets: mergeLocksAndGarbageCollect(secrets, {
          repository,
          scope: 'environment-secrets',
          environmentName,
        }),
      })),
  })
}

export async function upsertEnvironmentSecret(
  repository: string,
  environmentName: string,
  name: string,
  value: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<UpsertActionsSecretResult> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  const normalizedEnvironmentName = normalizeEnvironmentName(environmentName)
  const secretName = normalizeEntryName(name, 'Secret')
  const existingSecrets = await listSecretsInternal(
    repository,
    execRunner,
    normalizedEnvironmentName,
  )
  const existing = existingSecrets.find((secret) => secret.name === secretName)

  await execRunner(
    'gh',
    buildGhSecretSetArgs(
      repository,
      secretName,
      value,
      normalizedEnvironmentName,
    ),
  )

  const secret =
    (await readBackSecretMetadata(
      repository,
      secretName,
      execRunner,
      normalizedEnvironmentName,
    )) ?? buildFallbackSecretMetadata(secretName, existing)

  return {
    created: !existing,
    secret,
  }
}

export async function deleteEnvironmentSecret(
  repository: string,
  environmentName: string,
  name: string,
  options?: {
    execRunner?: ExecRunner
    status?: GhAuthStatus
  },
): Promise<void> {
  const execRunner = options?.execRunner ?? execGh
  const status = options?.status ?? (await getGhAuthStatus(execRunner))

  assertGhReady(status)
  parseRepository(repository)

  await execRunner(
    'gh',
    buildGhSecretDeleteArgs(
      repository,
      normalizeEntryName(name, 'Secret'),
      normalizeEnvironmentName(environmentName),
    ),
  )
}
