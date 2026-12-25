import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function loadReleaseContract({
  repoRoot,
  releaseTag,
  githubRepository,
}) {
  const rootPackageJson = JSON.parse(
    readFileSync(resolve(repoRoot, 'package.json'), 'utf8'),
  )
  const version = rootPackageJson.version ?? '0.0.0-dev'
  const expectedReleaseTag = `v${version}`

  if (releaseTag && releaseTag !== expectedReleaseTag) {
    throw new Error(
      `Tag ${releaseTag} does not match package.json version ${version}.`,
    )
  }

  const resolvedReleaseTag = releaseTag ?? expectedReleaseTag
  const repository = githubRepository?.trim() || null

  if (repository) {
    const repositoryParts = repository.split('/')

    if (repositoryParts.length !== 2 || repositoryParts.some((part) => !part)) {
      throw new Error('GitHub repository must use the owner/repo format.')
    }
  }

  return {
    expectedReleaseTag,
    github: {
      repository,
    },
    releaseTag: resolvedReleaseTag,
    version,
  }
}
