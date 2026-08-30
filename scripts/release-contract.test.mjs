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
  it('resolves the Apple Silicon release identity and artifact layout', () => {
    const repoRoot = createTestRepo({ version: '1.2.3' })

    const contract = loadReleaseContract({ repoRoot })

    expect(contract).toEqual({
      artifact: {
        baseName: 'secly-1.2.3-standalone',
        checksumFileName: 'secly-1.2.3-standalone.sha256',
        nativeModuleRelativePath: 'build/Release/better_sqlite3.node',
        standaloneMarkerRelativePath: '.secly-standalone',
        tarballFileName: 'secly-1.2.3-standalone.tar.gz',
      },
      expectedReleaseTag: 'v1.2.3',
      github: {
        releaseUrl: null,
        repository: null,
        tapRepository: null,
      },
      paths: {
        checksumPath: resolve(
          repoRoot,
          'dist/release/secly-1.2.3-standalone.sha256',
        ),
        formulaPath: resolve(repoRoot, 'dist/release/homebrew/secly.rb'),
        nativeModulePath: resolve(
          repoRoot,
          'dist/package/build/Release/better_sqlite3.node',
        ),
        releaseRoot: resolve(repoRoot, 'dist/release'),
        stagingRoot: resolve(repoRoot, 'dist/release/secly-1.2.3-standalone'),
        standaloneMarkerPath: resolve(
          repoRoot,
          'dist/package/.secly-standalone',
        ),
        standaloneRoot: resolve(repoRoot, 'dist/package'),
        tapFormulaPath: resolve(
          repoRoot,
          'dist/release/homebrew-tap/Formula/secly.rb',
        ),
        tapScaffoldPath: resolve(repoRoot, 'dist/release/homebrew-tap'),
        tarballPath: resolve(
          repoRoot,
          'dist/release/secly-1.2.3-standalone.tar.gz',
        ),
      },
      releaseTag: 'v1.2.3',
      targetArch: 'arm64',
      nodeFormula: 'node@22',
      nodeMajor: '22',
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

  it('derives GitHub release metadata and respects a tap override', () => {
    const repoRoot = createTestRepo({ version: '1.2.3' })

    expect(
      loadReleaseContract({
        githubRepository: 'chenghsj/secly',
        repoRoot,
      }).github,
    ).toEqual({
      releaseUrl:
        'https://github.com/chenghsj/secly/releases/download/v1.2.3/secly-1.2.3-standalone.tar.gz',
      repository: 'chenghsj/secly',
      tapRepository: 'chenghsj/homebrew-secly',
    })

    expect(
      loadReleaseContract({
        githubRepository: 'chenghsj/secly',
        repoRoot,
        tapRepository: 'release-owner/custom-tap',
      }).github.tapRepository,
    ).toBe('release-owner/custom-tap')
  })

  it('preserves the local development version fallback', () => {
    const repoRoot = createTestRepo({})

    expect(loadReleaseContract({ repoRoot }).version).toBe('0.0.0-dev')
  })
})
