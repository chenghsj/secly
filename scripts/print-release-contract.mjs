#!/usr/bin/env node

import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadReleaseContract } from './release-contract.mjs'

const scriptRoot = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptRoot, '..')
const releaseTag = process.env.GITHUB_REF_NAME?.trim()
const githubRepository = process.env.GITHUB_REPOSITORY?.trim()

if (!releaseTag) {
  throw new Error('GITHUB_REF_NAME is required.')
}

if (!githubRepository) {
  throw new Error('GITHUB_REPOSITORY is required.')
}

const contract = loadReleaseContract({
  githubRepository,
  releaseTag,
  repoRoot,
  tapRepository: process.env.HOMEBREW_TAP_REPOSITORY,
})

const outputs = {
  package_version: contract.version,
  release_tag: contract.releaseTag,
  artifact_base_name: contract.artifact.baseName,
  tarball_path: contract.paths.tarballPath,
  checksum_path: contract.paths.checksumPath,
  tap_repository: contract.github.tapRepository,
  tap_scaffold_path: contract.paths.tapScaffoldPath,
  native_module_path: contract.paths.nativeModulePath,
  target_arch: contract.targetArch,
  node_major: contract.nodeMajor,
}

for (const [key, value] of Object.entries(outputs)) {
  console.log(`${key}=${value}`)
}
