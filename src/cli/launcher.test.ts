import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

describe('Secly launcher', () => {
  it('uses a command-neutral recovery message when source dependencies are missing', () => {
    const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'secly-launcher-'))
    const fixtureLauncher = resolve(fixtureRoot, 'bin/secly.mjs')

    try {
      mkdirSync(dirname(fixtureLauncher), { recursive: true })
      cpSync(resolve(repoRoot, 'bin/secly.mjs'), fixtureLauncher)

      const result = spawnSync(process.execPath, [fixtureLauncher, 'status'], {
        cwd: fixtureRoot,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_PATH: '',
        },
      })

      expect(result.status).toBe(1)
      expect(result.stderr).toContain(
        'Run `npm install` from the Secly repository, then retry the command.',
      )
      expect(result.stderr).not.toContain('retry `secly ui`')
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true })
    }
  })
})
