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
})

const outputs = {
  package_version: contract.version,
  release_tag: contract.releaseTag,
  github_repository: contract.github.repository,
}

for (const [key, value] of Object.entries(outputs)) {
  console.log(`${key}=${value}`)
}
