const SUPPORTED_NODE_MAJORS = new Set([22, 24])

export function assertSupportedRuntime({ arch, nodeVersion, platform }) {
  if (platform !== 'darwin' || arch !== 'arm64') {
    throw new Error(
      `Secly supports Apple Silicon macOS only. Detected ${platform}/${arch}.`,
    )
  }

  const nodeMajor = Number.parseInt(nodeVersion.replace(/^v/, ''), 10)

  if (!SUPPORTED_NODE_MAJORS.has(nodeMajor)) {
    throw new Error(`Secly requires Node.js 22 or 24. Detected ${nodeVersion}.`)
  }
}
