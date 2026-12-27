#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')
const requiredOutputs = [
  resolve(repoRoot, 'dist/.secly-git-package'),
  resolve(repoRoot, 'dist/runtime/run-cli.mjs'),
  resolve(repoRoot, 'dist/server/server.js'),
]

if (requiredOutputs.every((outputPath) => existsSync(outputPath))) {
  console.log('GitHub npx package build is already ready.')
  process.exit(0)
}

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const result = spawnSync(npmCommand, ['run', 'build:git-package'], {
  cwd: repoRoot,
  env: process.env,
  stdio: 'inherit',
})

process.exit(result.status ?? 1)
