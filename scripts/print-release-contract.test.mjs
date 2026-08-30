import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const scriptsRoot = dirname(fileURLToPath(import.meta.url))
const testRoots = []

function createAdapterFixture() {
  const repoRoot = realpathSync(
    mkdtempSync(resolve(tmpdir(), 'secly-release-adapter-')),
  )
  const fixtureScriptsRoot = resolve(repoRoot, 'scripts')
  testRoots.push(repoRoot)
  mkdirSync(fixtureScriptsRoot)
  writeFileSync(
    resolve(repoRoot, 'package.json'),
    `${JSON.stringify({ version: '1.2.3' })}\n`,
    'utf8',
  )
  cpSync(
    resolve(scriptsRoot, 'release-contract.mjs'),
    resolve(fixtureScriptsRoot, 'release-contract.mjs'),
  )
  cpSync(
    resolve(scriptsRoot, 'print-release-contract.mjs'),
    resolve(fixtureScriptsRoot, 'print-release-contract.mjs'),
  )
  return { fixtureScriptsRoot, repoRoot }
}

function runAdapter(environment) {
  const { fixtureScriptsRoot, repoRoot } = createAdapterFixture()
  const result = spawnSync(
    process.execPath,
    [resolve(fixtureScriptsRoot, 'print-release-contract.mjs')],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, ...environment },
    },
  )

  return { ...result, repoRoot }
}

afterEach(() => {
  for (const testRoot of testRoots.splice(0)) {
    rmSync(testRoot, { force: true, recursive: true })
  }
})

describe('print-release-contract workflow adapter', () => {
  it('prints GitHub Actions outputs from the release contract', () => {
    const { repoRoot, status, stderr, stdout } = runAdapter({
      GITHUB_REF_NAME: 'v1.2.3',
      GITHUB_REPOSITORY: 'chenghsj/secly',
      HOMEBREW_TAP_REPOSITORY: 'release-owner/custom-tap',
    })

    expect(stderr).toBe('')
    expect(status).toBe(0)
    expect(stdout.trim().split('\n')).toEqual([
      'package_version=1.2.3',
      'release_tag=v1.2.3',
      'artifact_base_name=secly-1.2.3-standalone',
      `tarball_path=${resolve(repoRoot, 'dist/release/secly-1.2.3-standalone.tar.gz')}`,
      `checksum_path=${resolve(repoRoot, 'dist/release/secly-1.2.3-standalone.sha256')}`,
      'tap_repository=release-owner/custom-tap',
      `tap_scaffold_path=${resolve(repoRoot, 'dist/release/homebrew-tap')}`,
      `native_module_path=${resolve(repoRoot, 'dist/package/build/Release/better_sqlite3.node')}`,
      'target_arch=arm64',
      'node_major=22',
    ])
  })

  it('fails when required GitHub metadata is missing', () => {
    const { status, stderr } = runAdapter({
      GITHUB_REF_NAME: '',
      GITHUB_REPOSITORY: '',
      HOMEBREW_TAP_REPOSITORY: '',
    })

    expect(status).toBe(1)
    expect(stderr).toContain('GITHUB_REF_NAME is required.')

    const missingRepository = runAdapter({
      GITHUB_REF_NAME: 'v1.2.3',
      GITHUB_REPOSITORY: '',
      HOMEBREW_TAP_REPOSITORY: '',
    })

    expect(missingRepository.status).toBe(1)
    expect(missingRepository.stderr).toContain('GITHUB_REPOSITORY is required.')
  })

  it('fails when the release tag does not match package.json', () => {
    const { status, stderr } = runAdapter({
      GITHUB_REF_NAME: 'v1.2.4',
      GITHUB_REPOSITORY: 'chenghsj/secly',
      HOMEBREW_TAP_REPOSITORY: '',
    })

    expect(status).toBe(1)
    expect(stderr).toContain(
      'Tag v1.2.4 does not match package.json version 1.2.3.',
    )
  })
})
