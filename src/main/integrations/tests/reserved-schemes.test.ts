// The lists of schemes that live in src/main/ (the external-link gate's, the routed link schemes) cannot be read by the
// registry of integrations, which may not import src/main/, so it keeps a copy: each entry of each list is held to be reserved here.
import { describe, expect, it } from 'vitest'
import { WEB3_DECLARATION } from '../../../builtin-web3/declaration.js'
import { isReservedScheme } from '../../../integrations/reserved.js'
import { IANA_PROVISIONAL_SCHEMES, NEVER_EXTERNAL_SCHEMES, SCHEMES_OF_BUILT_IN_ROWS } from '../../../protocols/reserved-names.js'
import { NEVER_EXTERNAL } from '../../sessions/external-links.js'
import { ROUTED_SCHEMES } from '../builtins/link-schemes.js'

describe('the schemes the browser keeps in src/main/', () => {
  it.each([...NEVER_EXTERNAL])('reserves %s, which the external-link gate never hands out', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it('keeps no scheme of its own copy that the gate lacks, and none of the gate\'s that the copy lacks', () => {
    expect([...NEVER_EXTERNAL].sort()).toEqual([...NEVER_EXTERNAL_SCHEMES].sort())
  })

  it.each(ROUTED_SCHEMES)('reserves %s, a link scheme the browser reads with a grammar of its own', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })
})

describe('the schemes the browser ships a row for', () => {
  it('are the schemes of the declarations it ships, and stay open to a row though IANA lists one as provisional', () => {
    expect([...SCHEMES_OF_BUILT_IN_ROWS].sort()).toEqual([...WEB3_DECLARATION.schemes].sort())
    for (const scheme of SCHEMES_OF_BUILT_IN_ROWS) {
      expect(IANA_PROVISIONAL_SCHEMES.has(scheme), scheme).toBe(true)
      expect(isReservedScheme(scheme), scheme).toBe(false)
    }
  })
})
