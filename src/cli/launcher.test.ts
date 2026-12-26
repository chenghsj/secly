import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
      cpSync(
        resolve(repoRoot, 'bin/runtime-support.mjs'),
        resolve(fixtureRoot, 'bin/runtime-support.mjs'),
      )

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

  it('runs the CLI in production mode unless NODE_ENV is already set', () => {
    const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'secly-launcher-env-'))
    const fixtureLauncher = resolve(fixtureRoot, 'bin/secly.mjs')
    const runWithNodeEnv = (nodeEnv?: string) => {
      const { NODE_ENV: _inherited, ...env } = process.env

      return spawnSync(process.execPath, [fixtureLauncher], {
        encoding: 'utf8',
        env: nodeEnv ? { ...env, NODE_ENV: nodeEnv } : env,
      }).stdout.trim()
    }

    try {
      mkdirSync(resolve(fixtureRoot, 'dist/runtime'), { recursive: true })
      cpSync(resolve(repoRoot, 'bin'), dirname(fixtureLauncher), {
        recursive: true,
      })
      writeFileSync(
        resolve(fixtureRoot, 'dist/runtime/run-cli.mjs'),
        'console.log(process.env.NODE_ENV)\n',
        'utf8',
      )

      expect(runWithNodeEnv()).toBe('production')
      expect(runWithNodeEnv('development')).toBe('development')
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true })
    }
  })

  it('does not mistake a built source checkout for an installed package', () => {
    const fixtureRoot = mkdtempSync(resolve(tmpdir(), 'secly-launcher-source-'))
    const fixtureLauncher = resolve(fixtureRoot, 'bin/secly.mjs')

    try {
      mkdirSync(resolve(fixtureRoot, 'bin'), { recursive: true })
      mkdirSync(resolve(fixtureRoot, 'dist/runtime'), { recursive: true })
      mkdirSync(resolve(fixtureRoot, 'src/cli'), { recursive: true })
      cpSync(resolve(repoRoot, 'bin/secly.mjs'), fixtureLauncher)
      cpSync(
        resolve(repoRoot, 'bin/runtime-support.mjs'),
        resolve(fixtureRoot, 'bin/runtime-support.mjs'),
      )
      writeFileSync(
        resolve(fixtureRoot, 'dist/runtime/run-cli.mjs'),
        "throw new Error('bundled runtime should not run')\n",
        'utf8',
      )
      writeFileSync(
        resolve(fixtureRoot, 'src/cli/run-cli.ts'),
        'export {}\n',
        'utf8',
      )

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
      expect(result.stderr).not.toContain('bundled runtime should not run')
    } finally {
      rmSync(fixtureRoot, { force: true, recursive: true })
    }
  })
})
