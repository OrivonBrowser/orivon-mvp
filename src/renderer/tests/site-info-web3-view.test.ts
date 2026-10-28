import { describe, expect, it } from 'vitest'
import type { SiteTrust } from '../../main/browsing/site-trust.js'
import type { ProviderVerdict } from '../../trust/score-provider.js'
import { notCountedNote } from '../site-info/web3-view.js'

// The words the Web3 Score page gives for a judgement that is not counted here; the DOM is covered by the
// end-to-end specs that open the popover.

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

function judged (names: readonly string[], namesUnusable?: true): Extract<ProviderVerdict, { status: 'judged' }> {
  return {
    status: 'judged',
    provider: { name: 'Attila', address: 'x' },
    evaluation: { id: `cid:${CID}`, name: 'App', version: undefined, evaluated: '2026-10-05', trustlessity: { level: 4, privacy: true }, summary: undefined, operations: [], connections: [], evidence: [], names, ...(namesUnusable === true && { namesUnusable }) }
  }
}

const TRUST = { binding: 'no-home', homeDomain: undefined } as unknown as SiteTrust

describe('notCountedNote', () => {
  it('names the names the provider listed', () => {
    expect(notCountedNote(TRUST, judged(['a.eth']))).toMatch(/for a\.eth, not for this address/)
  })

  it('blames the manifest only when the provider listed no names', () => {
    expect(notCountedNote(TRUST, judged([]))).toMatch(/manifest names no home/)
  })

  it('says the listed names cannot be read here, and does not blame the manifest', () => {
    const note = notCountedNote(TRUST, judged([], true))
    expect(note).toMatch(/names this version of Orivon cannot read/)
    expect(note).not.toMatch(/manifest/)
  })
})
