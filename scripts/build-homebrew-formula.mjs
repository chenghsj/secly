#!/usr/bin/env node

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadReleaseContract } from './release-contract.mjs'

const currentFile = fileURLToPath(import.meta.url)
const scriptDir = dirname(currentFile)
const repoRoot = resolve(scriptDir, '..')

function parseArgs(argv) {
  const values = new Map()

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]

    if (!argument.startsWith('--')) {
      continue
    }

    const key = argument.slice(2)
    const value = argv[index + 1]

    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for --${key}.`)
    }

    values.set(key, value)
    index += 1
  }

  return values
}

function readSha256FromChecksumFile(checksumPath) {
  const checksumLine = readFileSync(checksumPath, 'utf8').trim()
  const [sha256] = checksumLine.split(/\s+/)

  if (!sha256) {
    throw new Error(`Could not parse SHA256 from ${checksumPath}.`)
  }

  return sha256
}

const args = parseArgs(process.argv.slice(2))
const githubRepo = args.get('github-repo')
const releaseContract = loadReleaseContract({
  githubRepository: githubRepo,
  releaseTag: args.get('release-tag'),
  repoRoot,
})
const url = args.get('url') ?? releaseContract.github.releaseUrl

if (!url) {
  throw new Error(
    'Usage: npm run build:formula -- (--url <hosted-tarball-url> | --github-repo <owner/repo>) [--release-tag <tag>] [--homepage <homepage-url>] [--sha256 <sha256>] [--output <path>].',
  )
}

const homepage =
  args.get('homepage') ??
  (githubRepo ? `https://github.com/${githubRepo}` : url)
const sha256 =
  args.get('sha256') ??
  readSha256FromChecksumFile(releaseContract.paths.checksumPath)
const outputPath = args.get('output')
  ? resolve(repoRoot, args.get('output'))
  : releaseContract.paths.formulaPath

const uninstallGuidance = [
  'Before removing the Homebrew formula, run:',
  '  secly uninstall --force',
  '',
  'Then remove the formula itself:',
  '  brew uninstall secly',
].join('\n')

const formula = [
  'class Secly < Formula',
  '  desc "Standalone local UI for managing GitHub repository variables"',
  `  homepage "${homepage}"`,
  `  url "${url}"`,
  `  version "${releaseContract.version}"`,
  `  sha256 "${sha256}"`,
  '',
  `  depends_on arch: :${releaseContract.targetArch}`,
  '  depends_on "gh"',
  `  depends_on "${releaseContract.nodeFormula}"`,
  '',
  '  def install',
  `    libexec.install Dir["*"], "${releaseContract.artifact.standaloneMarkerRelativePath}"`,
  `    node = formula_opt_bin("${releaseContract.nodeFormula}")/"node"`,
  '    (bin/"secly").write <<~EOS',
  '      #!/bin/bash',
  '      exec "#{node}" "#{libexec}/bin/secly.mjs" "$@"',
  '    EOS',
  '    chmod 0755, bin/"secly"',
  '  end',
  '',
  '  def caveats',
  '    <<~EOS',
  ...uninstallGuidance
    .split('\n')
    .map((line) => (line.length > 0 ? `      ${line}` : '')),
  '    EOS',
  '  end',
  '',
  '  test do',
  `    native_module = libexec/"${releaseContract.artifact.nativeModuleRelativePath}"`,
  `    assert_path_exists libexec/"${releaseContract.artifact.standaloneMarkerRelativePath}"`,
  `    system formula_opt_bin("${releaseContract.nodeFormula}")/"node", "-e", "require(#{native_module.to_s.dump})"`,
  '    output = shell_output("#{bin}/secly paths")',
  '    assert_match "App data root:", output',
  '  end',
  'end',
].join('\n')

mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, `${formula}\n`, 'utf8')

console.log(`Homebrew formula written to ${outputPath}`)
console.log(`Tarball: ${releaseContract.artifact.tarballFileName}`)
console.log(`SHA256: ${sha256}`)
