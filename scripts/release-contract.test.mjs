import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadReleaseContract } from './release-contract.mjs'

const testRoots = []

function createTestRepo(packageJson) {
  const repoRoot = mkdtempSync(resolve(tmpdir(), 'secly-release-contract-'))
  testRoots.push(repoRoot)
  writeFileSync(
    resolve(repoRoot, 'package.json'),
    `${JSON.stringify(packageJson)}\n`,
    'utf8',
  )
  return repoRoot
}

afterEach(() => {
  for (const testRoot of testRoots.splice(0)) {
    rmSync(testRoot, { force: true, recursive: true })
  }
})

describe('loadReleaseContract', () => {
  it('resolves the GitHub release identity', () => {
    const repoRoot = createTestRepo({ version: '1.2.3' })

    expect(loadReleaseContract({ repoRoot })).toEqual({
      expectedReleaseTag: 'v1.2.3',
      github: { repository: null },
      releaseTag: 'v1.2.3',
      version: '1.2.3',
    })
  })

  it('accepts the matching release tag and rejects a mismatch', () => {
    const repoRoot = createTestRepo({ version: '1.2.3' })

    expect(
      loadReleaseContract({ repoRoot, releaseTag: 'v1.2.3' }).releaseTag,
    ).toBe('v1.2.3')
    expect(() =>
      loadReleaseContract({ repoRoot, releaseTag: 'v1.2.4' }),
    ).toThrow('Tag v1.2.4 does not match package.json version 1.2.3.')
  })

  it('validates and returns GitHub repository metadata', () => {
    const repoRoot = createTestRepo({ version: '1.2.3' })

    expect(
      loadReleaseContract({
        githubRepository: 'chenghsj/secly',
        repoRoot,
      }).github,
    ).toEqual({ repository: 'chenghsj/secly' })

    expect(() =>
      loadReleaseContract({ githubRepository: 'invalid', repoRoot }),
    ).toThrow('GitHub repository must use the owner/repo format.')
  })

  it('preserves the local development version fallback', () => {
    const repoRoot = createTestRepo({})

    expect(loadReleaseContract({ repoRoot }).version).toBe('0.0.0-dev')
  })
})
