import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { CLI_LOGIN_COMMAND } from '../lib/product'
import type { GhAuthStatus } from './gh-auth.server'
import { GH_CLI_INSTALL_URL, getRecentGhAuthStatus } from './gh-auth.server'
import {
  getCurrentRequestSignal,
  resolveAbortedReadRequestFallback,
} from './request-abort.server'

const execFileAsync = promisify(execFile)

// Node stops a command after 1 MiB of output by default. GitHub sends more than
// 5 KB per repository, so an account with about 190 repositories exceeds that.
const GH_MAX_OUTPUT_BYTES = 64 * 1024 * 1024

// GitHub rejects more than 100 concurrent requests, and every read is a process.
const MAX_CONCURRENT_GH_READS = 20

export type ExecRunner = (
  file: string,
  args: string[],
) => Promise<{
  stderr: string
  stdout: string
}>

export type ExecRunnerWithOptions = (
  file: string,
  args: string[],
  options?: {
    signal?: AbortSignal
  },
) => Promise<{
  stderr: string
  stdout: string
}>

export type GhReadOptions = {
  execRunner?: ExecRunnerWithOptions
  signal?: AbortSignal
  status?: GhAuthStatus
}

export const execGh: ExecRunnerWithOptions = (file, args, options) =>
  execFileAsync(file, args, {
    maxBuffer: GH_MAX_OUTPUT_BYTES,
    signal: options?.signal,
  })

export function createConcurrencyLimit(limit: number) {
  const waiting: (() => void)[] = []
  let active = 0

  return async function runLimited<T>(task: () => Promise<T>): Promise<T> {
    if (active < limit) {
      active += 1
    } else {
      // The task that finishes hands its place over, so `active` stays the same.
      await new Promise<void>((resolve) => {
        waiting.push(resolve)
      })
    }

    try {
      return await task()
    } finally {
      const startNext = waiting.shift()

      if (startNext) {
        startNext()
      } else {
        active -= 1
      }
    }
  }
}

const runLimitedRead = createConcurrencyLimit(MAX_CONCURRENT_GH_READS)

const execGhRead: ExecRunnerWithOptions = (file, args, options) =>
  runLimitedRead(() => execGh(file, args, options))

export function assertGhReady(status: GhAuthStatus) {
  if (!status.ghInstalled) {
    throw new Error(
      `GitHub CLI is not installed. Install it from ${GH_CLI_INSTALL_URL}.`,
    )
  }

  if (!status.authenticated) {
    throw new Error(
      status.issues[0] ??
        `GitHub CLI is not authenticated. Run ${CLI_LOGIN_COMMAND} first.`,
    )
  }
}

/**
 * Runs a read alongside the auth check instead of after it. `finish` only sees
 * the result once the session is confirmed, so local side effects belong there.
 */
export async function readGhList<TResult, TItem>({
  finish,
  options,
  read,
}: {
  finish: (result: TResult) => TItem[]
  options?: GhReadOptions
  read: (execRunner: ExecRunner) => Promise<TResult>
}): Promise<TItem[]> {
  const signal = options?.signal ?? getCurrentRequestSignal()
  const execRunner = options?.execRunner ?? execGhRead

  try {
    const pendingResult = read((file, args) =>
      execRunner(file, args, { signal }),
    )
    // The auth check may throw first, and its message is the useful one.
    pendingResult.catch(() => {})

    assertGhReady(
      options?.status ?? (await getRecentGhAuthStatus(options?.execRunner)),
    )

    return finish(await pendingResult)
  } catch (error) {
    return resolveAbortedReadRequestFallback({
      error,
      fallback: [],
      signal,
    })
  }
}
