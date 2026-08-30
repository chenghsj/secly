import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const TARGET_ARCH = 'arm64'
const NODE_MAJOR = '22'
const NODE_FORMULA = `node@${NODE_MAJOR}`
const NATIVE_MODULE_RELATIVE_PATH = 'build/Release/better_sqlite3.node'
const STANDALONE_MARKER_RELATIVE_PATH = '.secly-standalone'

export function loadReleaseContract({
  repoRoot,
  releaseTag,
  githubRepository,
  tapRepository,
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
  const explicitTapRepository = tapRepository?.trim() || null
  let defaultTapRepository = null

  if (repository) {
    const repositoryParts = repository.split('/')

    if (repositoryParts.length !== 2 || repositoryParts.some((part) => !part)) {
      throw new Error('GitHub repository must use the owner/repo format.')
    }

    defaultTapRepository = `${repositoryParts[0]}/homebrew-${repositoryParts[1]}`
  }

  const artifactBaseName = `secly-${version}-standalone`
  const tarballFileName = `${artifactBaseName}.tar.gz`
  const checksumFileName = `${artifactBaseName}.sha256`
  const standaloneRoot = resolve(repoRoot, 'dist/package')
  const releaseRoot = resolve(repoRoot, 'dist/release')

  return {
    artifact: {
      baseName: artifactBaseName,
      checksumFileName,
      nativeModuleRelativePath: NATIVE_MODULE_RELATIVE_PATH,
      standaloneMarkerRelativePath: STANDALONE_MARKER_RELATIVE_PATH,
      tarballFileName,
    },
    expectedReleaseTag,
    github: {
      releaseUrl: repository
        ? `https://github.com/${repository}/releases/download/${resolvedReleaseTag}/${tarballFileName}`
        : null,
      repository,
      tapRepository: explicitTapRepository ?? defaultTapRepository,
    },
    paths: {
      checksumPath: resolve(releaseRoot, checksumFileName),
      formulaPath: resolve(releaseRoot, 'homebrew/secly.rb'),
      nativeModulePath: resolve(standaloneRoot, NATIVE_MODULE_RELATIVE_PATH),
      releaseRoot,
      stagingRoot: resolve(releaseRoot, artifactBaseName),
      standaloneMarkerPath: resolve(
        standaloneRoot,
        STANDALONE_MARKER_RELATIVE_PATH,
      ),
      standaloneRoot,
      tapFormulaPath: resolve(releaseRoot, 'homebrew-tap/Formula/secly.rb'),
      tapScaffoldPath: resolve(releaseRoot, 'homebrew-tap'),
      tarballPath: resolve(releaseRoot, tarballFileName),
    },
    releaseTag: resolvedReleaseTag,
    targetArch: TARGET_ARCH,
    nodeFormula: NODE_FORMULA,
    nodeMajor: NODE_MAJOR,
    version,
  }
}
