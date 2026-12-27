import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GhAuthStatus } from './gh-auth.server'
import { createConcurrencyLimit, execGh, readGhList } from './gh-read.server'

const mocks = vi.hoisted(() => ({ getRecentGhAuthStatus: vi.fn() }))

vi.mock('./gh-auth.server', () => ({
  GH_CLI_INSTALL_URL: 'https://cli.github.com',
  getRecentGhAuthStatus: mocks.getRecentGhAuthStatus,
}))

function createStatus(authenticated: boolean) {
  return {
    authenticated,
    ghInstalled: true,
    issues: authenticated ? [] : ['Sign in to GitHub first.'],
  } as unknown as GhAuthStatus
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('execGh', () => {
  it('accepts output beyond the 1 MiB that Node allows by default', async () => {
    const { stdout } = await execGh(process.execPath, [
      '-e',
      'process.stdout.write("x".repeat(2 * 1024 * 1024))',
    ])

    expect(stdout).toHaveLength(2 * 1024 * 1024)
  })
})

describe('createConcurrencyLimit', () => {
  it('never runs more tasks than allowed, and continues after a failure', async () => {
    const runLimited = createConcurrencyLimit(2)
    let active = 0
    let highest = 0

    const results = await Promise.allSettled(
      Array.from({ length: 7 }, (_, index) =>
        runLimited(async () => {
          active += 1
          highest = Math.max(highest, active)
          await new Promise((resolve) => setTimeout(resolve, 1))
          active -= 1

          if (index === 0) {
            throw new Error('failed')
          }

          return index
        }),
      ),
    )

    expect(highest).toBe(2)
    expect(active).toBe(0)
    expect(results.map(({ status }) => status)).toEqual([
      'rejected',
      ...Array.from({ length: 6 }, () => 'fulfilled'),
    ])
  })
})

describe('readGhList', () => {
  it('starts reading before the auth check settles', async () => {
    let confirmSession!: (status: GhAuthStatus) => void
    mocks.getRecentGhAuthStatus.mockReturnValue(
      new Promise((resolve) => {
        confirmSession = resolve
      }),
    )
    const read = vi.fn().mockResolvedValue(['a'])
    const finish = vi.fn((items: string[]) => items)
    const result = readGhList({ finish, read })

    await Promise.resolve()
    expect(read).toHaveBeenCalledTimes(1)
    expect(finish).not.toHaveBeenCalled()

    confirmSession(createStatus(true))
    await expect(result).resolves.toEqual(['a'])
  })

  it('reports the auth problem and drops the result when signed out', async () => {
    mocks.getRecentGhAuthStatus.mockResolvedValue(createStatus(false))
    const finish = vi.fn((items: string[]) => items)

    await expect(
      readGhList({ finish, read: async () => ['a'] }),
    ).rejects.toThrow('Sign in to GitHub first.')
    await expect(
      readGhList({
        finish,
        read: () => Promise.reject(new Error('HTTP 401')),
      }),
    ).rejects.toThrow('Sign in to GitHub first.')
    expect(finish).not.toHaveBeenCalled()
  })

  it('returns nothing, without finishing, when the request was aborted', async () => {
    mocks.getRecentGhAuthStatus.mockResolvedValue(createStatus(true))
    const controller = new AbortController()
    const finish = vi.fn((items: string[]) => items)
    controller.abort()

    await expect(
      readGhList({
        finish,
        options: { signal: controller.signal },
        read: (execRunner) =>
          execRunner(process.execPath, ['--version']).then(({ stdout }) => [
            stdout,
          ]),
      }),
    ).resolves.toEqual([])
    expect(finish).not.toHaveBeenCalled()
  })
})
