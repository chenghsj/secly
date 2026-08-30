#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadReleaseContract } from './release-contract.mjs'

const currentFile = fileURLToPath(import.meta.url)
const scriptDir = dirname(currentFile)
const repoRoot = resolve(scriptDir, '..')
const releaseContract = loadReleaseContract({ repoRoot })
const rootPackageJson = JSON.parse(
  readFileSync(resolve(repoRoot, 'package.json'), 'utf8'),
)
const { tarballPath, formulaPath } = releaseContract.paths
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
  HOMEBREW_NO_AUTOREMOVE: '1',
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

function isReleaseNodeInstalled() {
  return brewCommandSucceeds(['list', '--formula', releaseContract.nodeFormula])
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

async function findAvailablePort() {
  const server = createServer()

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : null

  await new Promise((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error)
        return
      }

      resolveClose()
    })
  })

  if (!port) {
    throw new Error('Could not reserve a port for the Homebrew UI smoke test.')
  }

  return port
}

async function stopChildProcess(child, exitPromise) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return
  }

  child.kill('SIGTERM')
  await Promise.race([exitPromise, delay(5_000)])

  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await exitPromise
  }
}

async function runInstalledUiSmoke(installedCli) {
  const port = await findAvailablePort()
  const pathTrapRoot = resolve(testHome, 'path-trap')
  const pathTrapNode = resolve(pathTrapRoot, 'node')

  mkdirSync(pathTrapRoot, { recursive: true })
  writeFileSync(
    pathTrapNode,
    '#!/bin/bash\necho "Homebrew launcher unexpectedly used node from PATH." >&2\nexit 97\n',
    'utf8',
  )
  chmodSync(pathTrapNode, 0o755)

  const child = spawn(
    installedCli,
    ['ui', '--no-open', '--port', String(port)],
    {
      cwd: tmpdir(),
      env: {
        ...process.env,
        HOME: testHome,
        PATH: `${pathTrapRoot}:${process.env.PATH ?? ''}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  const exitPromise = once(child, 'exit')
  let stdout = ''
  let stderr = ''

  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  child.stdout?.on('data', (chunk) => {
    stdout += chunk
  })
  child.stderr?.on('data', (chunk) => {
    stderr += chunk
  })

  try {
    const deadline = Date.now() + 10_000

    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `Installed Homebrew UI exited before becoming ready.\nstdout:\n${stdout || '(empty)'}\nstderr:\n${stderr || '(empty)'}`,
        )
      }

      try {
        const response = await fetch(
          `http://127.0.0.1:${port}/__secly__/health`,
        )

        if (
          response.status === 204 &&
          response.headers.get('x-secly-ui') === '1'
        ) {
          return
        }
      } catch {
        // The UI has not started listening yet.
      }

      await delay(100)
    }

    throw new Error(
      `Installed Homebrew UI did not become ready within 10 seconds.\nstdout:\n${stdout || '(empty)'}\nstderr:\n${stderr || '(empty)'}`,
    )
  } finally {
    await stopChildProcess(child, exitPromise)
    child.stdout?.destroy()
    child.stderr?.destroy()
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

if (
  !generatedFormula.includes(`depends_on arch: :${releaseContract.targetArch}`)
) {
  throw new Error(
    'Generated Homebrew formula is missing the Apple Silicon architecture requirement.',
  )
}

if (!generatedFormula.includes(`depends_on "${releaseContract.nodeFormula}"`)) {
  throw new Error(
    'Generated Homebrew formula is missing the pinned Node.js 22 dependency.',
  )
}

if (
  !generatedFormula.includes(
    `node = formula_opt_bin("${releaseContract.nodeFormula}")/"node"`,
  )
) {
  throw new Error(
    'Generated Homebrew launcher is not pinned to the Node.js 22 dependency.',
  )
}

if (!generatedFormula.includes('require(#{native_module.to_s.dump})')) {
  throw new Error(
    'Generated Homebrew formula test does not load the native SQLite module.',
  )
}

if (
  !generatedFormula.includes(
    `libexec.install Dir["*"], "${releaseContract.artifact.standaloneMarkerRelativePath}"`,
  )
) {
  throw new Error(
    'Generated Homebrew formula does not install the standalone package marker.',
  )
}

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
const hadReleaseNodeInstalled = isReleaseNodeInstalled()
let shouldUninstall = false

try {
  if (hasBrewCommand('trust')) {
    runCommand('brew', ['trust', '--tap', `${tapOwner}/${tapRepo}`], {
      env: brewEnv,
    })
  }

  runCommand('brew', ['install', '--formula', tapFormulaPath], {
    env: brewEnv,
  })
  shouldUninstall = true

  runCommand('brew', ['test', `${tapOwner}/${tapRepo}/secly`], { env: brewEnv })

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

  await runInstalledUiSmoke(installedCli)

  console.log(pathsOutput)
  console.log('Homebrew formula install/smoke-test flow passed.')
} finally {
  if (shouldUninstall || isSeclyInstalled()) {
    runCommand('brew', ['uninstall', '--formula', 'secly'], {
      env: brewEnv,
    })
  }

  if (!hadReleaseNodeInstalled && isReleaseNodeInstalled()) {
    runCommand(
      'brew',
      ['uninstall', '--formula', releaseContract.nodeFormula],
      {
        env: brewEnv,
      },
    )
  }

  rmSync(tapRoot, { force: true, recursive: true })
  rmSync(testHome, { force: true, recursive: true })
  rmSync(stagedReleaseRoot, { force: true, recursive: true })
}
