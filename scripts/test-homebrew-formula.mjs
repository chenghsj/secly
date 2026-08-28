#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const currentFile = fileURLToPath(import.meta.url)
const scriptDir = dirname(currentFile)
const repoRoot = resolve(scriptDir, '..')
const rootPackageJson = JSON.parse(
  readFileSync(resolve(repoRoot, 'package.json'), 'utf8'),
)

const version = rootPackageJson.version ?? '0.0.0-dev'
const artifactBaseName = `secly-${version}-standalone`
const tarballPath = resolve(
  repoRoot,
  'dist/release',
  `${artifactBaseName}.tar.gz`,
)
const formulaPath = resolve(repoRoot, 'dist/release/homebrew/secly.rb')
const formulaHomepage =
  process.env.SECLY_HOMEBREW_HOMEPAGE ??
  rootPackageJson.homepage ??
  'https://example.com/secly'
const tapOwner = 'secly'
const tapRepo = `local-test-${process.pid}-${Date.now()}`
const testHome = mkdtempSync(resolve(tmpdir(), 'secly-homebrew-test-'))
const stagedReleaseRoot = mkdtempSync(
  resolve(tmpdir(), 'secly-homebrew-release-'),
)
const stagedTarballPath = resolve(stagedReleaseRoot, basename(tarballPath))
const brewEnv = {
  ...process.env,
  HOMEBREW_NO_ANALYTICS: '1',
  HOMEBREW_NO_AUTO_UPDATE: '1',
  HOMEBREW_NO_ENV_HINTS: '1',
  HOMEBREW_NO_INSTALL_CLEANUP: '1',
  XDG_CONFIG_HOME: resolve(testHome, '.config'),
}

function resolveNpmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm'
}

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: options.env ?? process.env,
    stdio: options.stdio ?? 'inherit',
  })

  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with code ${result.status ?? 1}.`,
    )
  }
}

function readCommandOutput(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: 'pipe',
  })

  const stdout = typeof result.stdout === 'string' ? result.stdout.trim() : ''
  const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : ''
  const spawnError = result.error
    ? `\nspawn error:\n${result.error.message}`
    : ''

  if (result.error || result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with code ${result.status ?? 1}.${spawnError}\nstdout:\n${stdout || '(empty)'}\nstderr:\n${stderr || '(empty)'}`,
    )
  }

  return stdout
}

function brewCommandSucceeds(args) {
  const result = spawnSync('brew', args, {
    env: brewEnv,
    stdio: 'ignore',
  })

  return result.status === 0
}

function isSeclyInstalled() {
  return brewCommandSucceeds(['list', '--formula', 'secly'])
}

function hasBrewCommand(command) {
  return brewCommandSucceeds(['command', command])
}

function createTemporaryTap() {
  const brewRepository = readCommandOutput('brew', ['--repository'], {
    env: brewEnv,
  })
  const tapRoot = resolve(
    brewRepository,
    'Library/Taps',
    tapOwner,
    `homebrew-${tapRepo}`,
  )
  const tapFormulaPath = resolve(tapRoot, 'Formula/secly.rb')

  mkdirSync(resolve(tapRoot, 'Formula'), { recursive: true })
  cpSync(formulaPath, tapFormulaPath)

  return {
    tapFormulaPath,
    tapRoot,
  }
}

if (isSeclyInstalled()) {
  throw new Error(
    'Homebrew formula "secly" is already installed. Uninstall it before running npm run test:homebrew.',
  )
}

runCommand(resolveNpmCommand(), ['run', 'build:release'])
cpSync(tarballPath, stagedTarballPath)
runCommand(process.execPath, [
  resolve(scriptDir, 'build-homebrew-formula.mjs'),
  '--url',
  pathToFileURL(stagedTarballPath).href,
  '--homepage',
  formulaHomepage,
])

const generatedFormula = readFileSync(formulaPath, 'utf8')

if (!generatedFormula.includes('secly uninstall --force')) {
  throw new Error(
    'Generated Homebrew formula is missing Secly cleanup guidance.',
  )
}

if (!generatedFormula.includes('brew uninstall secly')) {
  throw new Error(
    'Generated Homebrew formula is missing Homebrew uninstall guidance.',
  )
}

const { tapFormulaPath, tapRoot } = createTemporaryTap()
let shouldUninstall = false

try {
  if (hasBrewCommand('trust')) {
    runCommand('brew', ['trust', '--tap', `${tapOwner}/${tapRepo}`], {
      env: brewEnv,
    })
  }

  runCommand(
    'brew',
    ['install', '--formula', '--ignore-dependencies', tapFormulaPath],
    {
      env: brewEnv,
    },
  )
  shouldUninstall = true

  const installedPrefix = readCommandOutput('brew', ['--prefix', 'secly'], {
    env: brewEnv,
  })
  const installedCli = resolve(installedPrefix, 'bin/secly')
  const pathsOutput = readCommandOutput(installedCli, ['paths'], {
    env: {
      ...process.env,
      HOME: testHome,
    },
  })

  if (!pathsOutput.includes('App data root:')) {
    throw new Error(
      'Installed Homebrew CLI did not print the expected paths output.',
    )
  }

  console.log(pathsOutput)
  console.log('Homebrew formula install/smoke-test flow passed.')
} finally {
  if (shouldUninstall || isSeclyInstalled()) {
    runCommand('brew', ['uninstall', '--formula', 'secly'], {
      env: brewEnv,
    })
  }

  rmSync(tapRoot, { force: true, recursive: true })
  rmSync(testHome, { force: true, recursive: true })
  rmSync(stagedReleaseRoot, { force: true, recursive: true })
}
