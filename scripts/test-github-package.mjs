#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, dirname, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')
const testRoot = mkdtempSync(resolve(tmpdir(), 'secly-github-package-'))
const testHome = resolve(testRoot, 'home')
const npmCache = resolve(testRoot, 'npm-cache')
const packRoot = resolve(testRoot, 'pack')
const fakeBin = resolve(testRoot, 'bin')
const rootPackageJson = JSON.parse(
  readFileSync(resolve(repoRoot, 'package.json'), 'utf8'),
)

function resolveNpmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm'
}

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    encoding: 'utf8',
    env: options.env ?? process.env,
    maxBuffer: 32 * 1024 * 1024,
    stdio: 'pipe',
  })
  const expectedStatus = options.expectedStatus ?? 0

  if (result.error || result.status !== expectedStatus) {
    throw new Error(
      [
        command +
          ' ' +
          args.join(' ') +
          ' exited with code ' +
          (result.status ?? 1) +
          '.',
        'stdout:',
        result.stdout || '(empty)',
        'stderr:',
        result.stderr || '(empty)',
      ].join('\n'),
    )
  }

  return result
}

function npmExecArgs(packagePath, commandArgs) {
  return [
    'exec',
    '--yes',
    '--cache',
    npmCache,
    '--package',
    packagePath,
    '--',
    'secly',
    ...commandArgs,
  ]
}

function packagedEnvironment() {
  return { ...process.env, HOME: testHome }
}

function packagedEnvironmentWithoutGh() {
  const pathWithoutGh = (process.env.PATH ?? '')
    .split(delimiter)
    .filter((pathEntry) => !existsSync(resolve(pathEntry, 'gh')))
    .join(delimiter)

  return {
    ...packagedEnvironment(),
    PATH: pathWithoutGh,
  }
}

// Stands in for a signed-in GitHub CLI, so the UI can load real app data.
function packagedEnvironmentWithSignedInGh() {
  const timestamp = '2026-01-01T00:00:00Z'
  const authStatus = {
    hosts: {
      'github.com': [
        {
          active: true,
          host: 'github.com',
          login: 'smoke-user',
          state: 'success',
        },
      ],
    },
  }
  const repositoryPages = [
    [
      {
        full_name: 'smoke-user/app',
        html_url: 'https://github.com/smoke-user/app',
        name: 'app',
        owner: { login: 'smoke-user' },
        permissions: { admin: true },
        private: false,
        updated_at: timestamp,
      },
    ],
  ]
  const variablePages = [
    {
      total_count: 1,
      variables: [
        {
          created_at: timestamp,
          name: 'SMOKE_VARIABLE',
          updated_at: timestamp,
          value: 'ok',
        },
      ],
    },
  ]

  mkdirSync(fakeBin, { recursive: true })
  writeFileSync(
    resolve(fakeBin, 'gh'),
    [
      '#!/bin/sh',
      'case "$*" in',
      `  'auth status'*) echo '${JSON.stringify(authStatus)}' ;;`,
      `  *'/user/repos'*) echo '${JSON.stringify(repositoryPages)}' ;;`,
      `  *'/actions/variables'*) echo '${JSON.stringify(variablePages)}' ;;`,
      '  *) echo "Unexpected gh call: $*" >&2; exit 1 ;;',
      'esac',
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o755 },
  )

  return {
    ...packagedEnvironment(),
    PATH: [fakeBin, process.env.PATH ?? ''].join(delimiter),
  }
}

async function assertVariablesPage(port) {
  const response = await fetch('http://127.0.0.1:' + port + '/variables')
  const html = await response.text()

  if (!response.ok || !html.includes('SMOKE_VARIABLE')) {
    throw new Error(
      'Variables page did not load on a fresh install (HTTP ' +
        response.status +
        ').',
    )
  }
}

function findInstalledPackageRoot() {
  const npxRoot = resolve(npmCache, '_npx')

  for (const entry of readdirSync(npxRoot)) {
    const packageRoot = resolve(npxRoot, entry, 'node_modules/secly')

    if (existsSync(resolve(packageRoot, 'dist/.secly-git-package'))) {
      return packageRoot
    }
  }

  throw new Error('Could not locate the installed GitHub package in npx cache.')
}

function assertPackagedSqliteReadWrite(databasePath) {
  const packageRoot = findInstalledPackageRoot()
  const testScript = [
    "const { createRequire } = require('node:module')",
    "const { resolve } = require('node:path')",
    "const packageRequire = createRequire(resolve(process.argv[1], 'package.json'))",
    "const Database = packageRequire('better-sqlite3')",
    'const database = new Database(process.argv[2])',
    'database.exec("CREATE TABLE package_smoke_test (value TEXT NOT NULL); INSERT INTO package_smoke_test (value) VALUES (\'ok\');")',
    "const result = database.prepare('SELECT value FROM package_smoke_test LIMIT 1').get()",
    'database.close()',
    "if (result?.value !== 'ok') process.exit(1)",
  ].join(';')

  runCommand(process.execPath, ['-e', testScript, packageRoot, databasePath], {
    env: packagedEnvironment(),
  })
}

async function findAvailablePort() {
  const server = createServer()

  await new Promise((fulfill, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', fulfill)
  })

  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : null

  await new Promise((fulfill, reject) => {
    server.close((error) => (error ? reject(error) : fulfill()))
  })

  if (!port) {
    throw new Error(
      'Could not reserve a port for the GitHub package smoke test.',
    )
  }

  return port
}

async function stopChildProcess(child, exitPromise) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return
  }

  child.kill('SIGINT')
  await Promise.race([exitPromise, delay(5_000)])

  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM')
    await Promise.race([exitPromise, delay(5_000)])
  }

  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
    await exitPromise
  }
}

async function runUiSmoke(packagePath) {
  const port = await findAvailablePort()
  const child = spawn(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['ui', '--no-open', '--port', String(port)]),
    {
      cwd: tmpdir(),
      env: packagedEnvironmentWithSignedInGh(),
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
    const deadline = Date.now() + 30_000
    let ready = false

    while (!ready && Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          [
            'GitHub package UI exited before becoming ready.',
            'stdout:',
            stdout || '(empty)',
            'stderr:',
            stderr || '(empty)',
          ].join('\n'),
        )
      }

      try {
        const health = await fetch(
          'http://127.0.0.1:' + port + '/__secly__/health',
        )

        if (health.status === 204 && health.headers.get('x-secly-ui') === '1') {
          const appResponse = await fetch(
            'http://127.0.0.1:' + port + '/connect',
          )

          ready = appResponse.ok
        }
      } catch {
        // The packaged UI has not started listening yet.
      }

      await delay(100)
    }

    if (!ready) {
      throw new Error(
        [
          'GitHub package UI did not become ready within 30 seconds.',
          'stdout:',
          stdout || '(empty)',
          'stderr:',
          stderr || '(empty)',
        ].join('\n'),
      )
    }

    await assertVariablesPage(port)
  } finally {
    await stopChildProcess(child, exitPromise)
    child.stdout?.destroy()
    child.stderr?.destroy()
  }
}

try {
  mkdirSync(packRoot, { recursive: true })
  runCommand(resolveNpmCommand(), ['pack', '--pack-destination', packRoot])

  const tarballs = readdirSync(packRoot).filter((entry) =>
    entry.endsWith('.tgz'),
  )

  if (tarballs.length !== 1) {
    throw new Error(
      'Expected one package tarball, found ' + tarballs.length + '.',
    )
  }

  const packagePath = resolve(packRoot, tarballs[0])
  const packageEntries = runCommand('tar', ['-tf', packagePath]).stdout

  for (const requiredEntry of [
    'package/bin/secly.mjs',
    'package/bin/runtime-support.mjs',
    'package/dist/.secly-git-package',
    'package/dist/runtime/run-cli.mjs',
  ]) {
    if (!packageEntries.includes(requiredEntry)) {
      throw new Error('Packed GitHub package is missing ' + requiredEntry + '.')
    }
  }

  for (const forbiddenEntry of [
    'package/src/',
    'package/scripts/',
    'package/dist/server/assets/',
    'node_modules/',
    'better_sqlite3.node',
    'homebrew',
  ]) {
    if (packageEntries.toLowerCase().includes(forbiddenEntry.toLowerCase())) {
      throw new Error('Packed GitHub package includes ' + forbiddenEntry + '.')
    }
  }

  const packagedServer = runCommand('tar', [
    '-xOf',
    packagePath,
    'package/dist/server/server.js',
  ]).stdout

  if (packagedServer.includes('react-dom-server.node.development')) {
    throw new Error('Packed GitHub package bundles the React dev build.')
  }

  const versionResult = runCommand(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['--version']),
    { env: packagedEnvironment() },
  )

  if (versionResult.stdout.trim() !== rootPackageJson.version) {
    throw new Error(
      'Expected Secly ' +
        rootPackageJson.version +
        ', got ' +
        versionResult.stdout.trim() +
        '.',
    )
  }

  const statusResult = runCommand(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['status']),
    { env: packagedEnvironment() },
  )

  if (!statusResult.stdout.includes('Run mode:      GitHub package')) {
    throw new Error('Packaged status did not report GitHub package mode.')
  }

  if (statusResult.stdout.includes(npmCache)) {
    throw new Error('Packaged status exposed its temporary npx cache path.')
  }

  const pathsResult = runCommand(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['paths']),
    { env: packagedEnvironment() },
  )

  if (!pathsResult.stdout.includes(testHome)) {
    throw new Error('Packaged paths did not resolve from the isolated HOME.')
  }

  const missingGhResult = runCommand(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['status']),
    { env: packagedEnvironmentWithoutGh() },
  )

  if (!missingGhResult.stdout.includes('GitHub CLI:   missing')) {
    throw new Error('Packaged status did not report a missing GitHub CLI.')
  }

  const installResult = runCommand(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['install']),
    { env: packagedEnvironment(), expectedStatus: 1 },
  )

  if (!installResult.stderr.includes("unknown command 'install'")) {
    throw new Error('Packaged CLI unexpectedly exposed the install command.')
  }

  const rebuildResult = runCommand(
    resolveNpmCommand(),
    npmExecArgs(packagePath, ['ui', '--rebuild']),
    { env: packagedEnvironment(), expectedStatus: 1 },
  )

  if (!rebuildResult.stderr.includes('--rebuild is only available')) {
    throw new Error('Packaged CLI did not reject ui --rebuild clearly.')
  }

  await runUiSmoke(packagePath)

  const appRoot = resolve(testHome, 'Library/Application Support/secly')

  if (existsSync(resolve(testHome, '.local/bin/secly'))) {
    throw new Error('Packaged CLI created a persistent local shim.')
  }

  if (existsSync(resolve(appRoot, 'install-state.json'))) {
    throw new Error('Packaged CLI recorded its npx cache as an installation.')
  }

  const databasePath = resolve(appRoot, 'data/secly.sqlite')

  if (!existsSync(databasePath)) {
    throw new Error('Packaged UI did not create the Secly SQLite database.')
  }

  assertPackagedSqliteReadWrite(databasePath)

  console.log('GitHub npx package smoke test passed.')
} finally {
  rmSync(testRoot, {
    force: true,
    maxRetries: 5,
    recursive: true,
    retryDelay: 100,
  })
}
