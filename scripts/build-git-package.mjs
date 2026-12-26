#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { build } from 'esbuild'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')
const runtimeOutputFile = resolve(repoRoot, 'dist/runtime/run-cli.mjs')
const serverOutputFile = resolve(repoRoot, 'dist/server/server.js')
const bundledServerOutputFile = resolve(
  repoRoot,
  'dist/server/server.bundled.js',
)
const serverAssetsRoot = resolve(repoRoot, 'dist/server/assets')
const packageMarker = resolve(repoRoot, 'dist/.secly-git-package')
const banner =
  "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url); import { fileURLToPath as __fileURLToPath } from 'node:url'; import { dirname as __dirnameFunc } from 'node:path'; const __filename = __fileURLToPath(import.meta.url); const __dirname = __dirnameFunc(__filename);"

const sharedBuildOptions = {
  banner: { js: banner },
  bundle: true,
  // Without this, the package ships and runs React's development build.
  define: { 'process.env.NODE_ENV': '"production"' },
  external: ['better-sqlite3'],
  format: 'esm',
  // Prefer ESM entries so packages such as lucide-react can be tree-shaken.
  mainFields: ['module', 'main'],
  // Identifiers stay readable so user-reported stack traces remain useful.
  minifySyntax: true,
  minifyWhitespace: true,
  platform: 'node',
  sourcemap: false,
  target: 'node22',
}

function resolveNpmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm'
}

function runCommand(command, args) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    env: process.env,
    stdio: 'inherit',
  })

  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

rmSync(resolve(repoRoot, 'dist'), { force: true, recursive: true })
runCommand(resolveNpmCommand(), ['run', 'build'])
mkdirSync(dirname(runtimeOutputFile), { recursive: true })

await build({
  ...sharedBuildOptions,
  entryPoints: [resolve(repoRoot, 'src/cli/run-cli.ts')],
  outfile: runtimeOutputFile,
  plugins: [
    {
      // The CLI never handles web requests, so keep the server framework out.
      name: 'cli-without-web-request',
      setup(esbuildBuild) {
        esbuildBuild.onResolve(
          { filter: /^@tanstack\/react-start\/server$/ },
          ({ path }) => ({ namespace: 'cli-stub', path }),
        )
        esbuildBuild.onLoad({ filter: /.*/, namespace: 'cli-stub' }, () => ({
          contents:
            "export function getRequest() { throw new Error('The CLI has no web request.') }",
        }))
      },
    },
  ],
  tsconfig: resolve(repoRoot, 'tsconfig.json'),
})

await build({
  ...sharedBuildOptions,
  entryPoints: [serverOutputFile],
  outfile: bundledServerOutputFile,
})

renameSync(bundledServerOutputFile, serverOutputFile)
// The bundled server inlines these chunks, so the package does not need them.
rmSync(serverAssetsRoot, { force: true, recursive: true })

writeFileSync(packageMarker, '', 'utf8')

console.log('GitHub npx package build ready under dist/')
