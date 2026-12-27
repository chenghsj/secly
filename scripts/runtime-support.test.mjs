import { describe, expect, it } from 'vitest'
import { assertSupportedRuntime } from '../bin/runtime-support.mjs'

describe('assertSupportedRuntime', () => {
  it.each(['v22.20.0', 'v24.10.0'])(
    'accepts Apple Silicon macOS on Node %s',
    (nodeVersion) => {
      expect(() =>
        assertSupportedRuntime({
          arch: 'arm64',
          nodeVersion,
          platform: 'darwin',
        }),
      ).not.toThrow()
    },
  )

  it('rejects unsupported operating systems and architectures', () => {
    expect(() =>
      assertSupportedRuntime({
        arch: 'x64',
        nodeVersion: 'v22.20.0',
        platform: 'darwin',
      }),
    ).toThrow('Secly supports Apple Silicon macOS only. Detected darwin/x64.')
  })

  it('rejects unsupported Node.js major versions', () => {
    expect(() =>
      assertSupportedRuntime({
        arch: 'arm64',
        nodeVersion: 'v26.0.0',
        platform: 'darwin',
      }),
    ).toThrow('Secly requires Node.js 22 or 24. Detected v26.0.0.')
  })
})
