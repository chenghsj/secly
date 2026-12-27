import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

const scriptsRoot = dirname(fileURLToPath(import.meta.url))
const testRoots = []

function runAdapter(environment) {
  const repoRoot = mkdtempSync(resolve(tmpdir(), 'secly-release-adapter-'))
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

  return spawnSync(
    process.execPath,
    [resolve(fixtureScriptsRoot, 'print-release-contract.mjs')],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      env: { ...process.env, ...environment },
    },
  )
}

afterEach(() => {
  for (const testRoot of testRoots.splice(0)) {
    rmSync(testRoot, { force: true, recursive: true })
  }
})

describe('print-release-contract workflow adapter', () => {
  it('prints GitHub Actions outputs from the release contract', () => {
    const { status, stderr, stdout } = runAdapter({
      GITHUB_REF_NAME: 'v1.2.3',
      GITHUB_REPOSITORY: 'chenghsj/secly',
    })

    expect(stderr).toBe('')
    expect(status).toBe(0)
    expect(stdout.trim().split('\n')).toEqual([
      'package_version=1.2.3',
      'release_tag=v1.2.3',
      'github_repository=chenghsj/secly',
    ])
  })

  it('fails when required GitHub metadata is missing', () => {
    const missingTag = runAdapter({
      GITHUB_REF_NAME: '',
      GITHUB_REPOSITORY: '',
    })

    expect(missingTag.status).toBe(1)
    expect(missingTag.stderr).toContain('GITHUB_REF_NAME is required.')

    const missingRepository = runAdapter({
      GITHUB_REF_NAME: 'v1.2.3',
      GITHUB_REPOSITORY: '',
    })

    expect(missingRepository.status).toBe(1)
    expect(missingRepository.stderr).toContain('GITHUB_REPOSITORY is required.')
  })

  it('fails when the release tag does not match package.json', () => {
    const { status, stderr } = runAdapter({
      GITHUB_REF_NAME: 'v1.2.4',
      GITHUB_REPOSITORY: 'chenghsj/secly',
    })

    expect(status).toBe(1)
    expect(stderr).toContain(
      'Tag v1.2.4 does not match package.json version 1.2.3.',
    )
  })
})
