// The lists of schemes that live in src/main/ (the external-link gate's, the routed link schemes) cannot be read by the
// registry of integrations, which may not import src/main/, so it keeps a copy: each entry of each list is held to be reserved here.
import { describe, expect, it } from 'vitest'
import { WEB3_DECLARATION } from '../../../packages/web3/integration/declaration.js'
import { isReservedScheme } from '../../../integrations/reserved.js'
import { NEVER_EXTERNAL_SCHEMES } from '../../../protocols/reserved-names.js'
import { NEVER_EXTERNAL } from '../../sessions/external-links.js'
import { ROUTED_SCHEMES } from '../builtins/link-schemes.js'

describe('the schemes the browser keeps in src/main/', () => {
  it.each([...NEVER_EXTERNAL])('reserves %s, which the external-link gate never hands out', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it('keeps no scheme of its own copy that the gate lacks, and none of the gate\'s that the copy lacks', () => {
    expect([...NEVER_EXTERNAL].sort()).toEqual([...NEVER_EXTERNAL_SCHEMES].sort())
  })

  it.each(ROUTED_SCHEMES)('reserves %s, a link scheme the browser gives rows of its own', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })
})

describe('the schemes the browser ships a row for', () => {
  it('stay open to a row an integration brings, which may stand beside the shipped one, idle', () => {
    expect(WEB3_DECLARATION.schemes.length).toBeGreaterThan(0)
    for (const scheme of WEB3_DECLARATION.schemes) expect(isReservedScheme(scheme), scheme).toBe(false)
  })
})
