#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertSupportedRuntime } from './runtime-support.mjs'

try {
  assertSupportedRuntime({
    arch: process.arch,
    nodeVersion: process.version,
    platform: process.platform,
  })
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

const launcherFile = realpathSync(fileURLToPath(import.meta.url))
const requireFromLauncher = createRequire(launcherFile)
const binDir = dirname(launcherFile)
const repoRoot = resolve(binDir, '..')
const bundledEntrypoint = resolve(repoRoot, 'dist/runtime/run-cli.mjs')
const sourceEntrypoint = resolve(repoRoot, 'src/cli/run-cli.ts')

const usesBundledRuntime =
  !existsSync(sourceEntrypoint) && existsSync(bundledEntrypoint)
let sourceRuntimeLoader = null

if (!usesBundledRuntime) {
  try {
    sourceRuntimeLoader = requireFromLauncher.resolve('tsx')
  } catch {
    console.error(
      'Secly source dependencies are missing. Run `npm install` from the Secly repository, then retry the command.',
    )
    process.exit(1)
  }
}

const result = spawnSync(
  process.execPath,
  usesBundledRuntime
    ? [bundledEntrypoint, ...process.argv.slice(2)]
    : [
        '--import',
        sourceRuntimeLoader,
        sourceEntrypoint,
        ...process.argv.slice(2),
      ],
  {
    cwd: usesBundledRuntime ? process.cwd() : repoRoot,
    // Set before anything loads React, which picks its build at import time.
    env: { NODE_ENV: 'production', ...process.env },
    stdio: 'inherit',
  },
)

if (result.error) {
  console.error(result.error.message)
}

process.exit(result.status ?? 1)
