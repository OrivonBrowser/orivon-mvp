import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseKnownNamespaceSeam, testKnownNamespaces } from '../namespace-test-seam.js'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('the namespaces a test build maps besides the known list', () => {
  it('are the names the variable lists, trimmed, each once, in order', () => {
    expect(parseKnownNamespaceSeam('.fixturens, .other,.fixturens')).toEqual(['.fixturens', '.other'])
  })

  it('are none when the variable is unset or empty', () => {
    expect(parseKnownNamespaceSeam(undefined)).toEqual([])
    expect(parseKnownNamespaceSeam('')).toEqual([])
    expect(parseKnownNamespaceSeam(' , ')).toEqual([])
  })

  it('refuse a reserved name, one Orivon cannot route, and a clause that is not a namespace, since the value ends up in a switch', () => {
    for (const bad of ['.com', '.localhost', '.lan', '.123', '.a-', '.UPPER', 'fixturens', '.a b', '.x EXCLUDE *', '*']) {
      expect(() => parseKnownNamespaceSeam(`.fine,${bad}`), bad).toThrow(/ORIVON_TEST_KNOWN_NAMESPACES/)
    }
  })

  it('are none in a build without the test flag, whatever the variable holds', () => {
    vi.stubEnv('ORIVON_TEST_KNOWN_NAMESPACES', '.fixturens')
    expect(testKnownNamespaces()).toEqual([])
  })

  it('are read from the variable in a build with the test flag', async () => {
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    vi.stubEnv('ORIVON_TEST_KNOWN_NAMESPACES', '.fixturens')
    vi.resetModules()
    const seam = await import('../namespace-test-seam.js')
    expect(seam.testKnownNamespaces()).toEqual(['.fixturens'])
  })

  it('stop a launch that names a namespace it cannot have, in a build with the test flag', async () => {
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    vi.stubEnv('ORIVON_TEST_KNOWN_NAMESPACES', '.com')
    vi.resetModules()
    const seam = await import('../namespace-test-seam.js')
    expect(() => seam.testKnownNamespaces()).toThrow(/reserved/)
  })
})
