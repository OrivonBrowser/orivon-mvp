import { describe, expect, it } from 'vitest'
import { callViewOf } from '../../../../standards/call-view.js'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import { agentConfirmSpec } from '../../../../main/agent-floor/agent-confirm.js'
import { decodeFacts } from '../../../../main/standards/builtin-decoders.js'
import { viewOf } from '../../../../main/shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../../../main/shell/confirm-sheet/confirm-spec.js'
import { answerNote, confirmButtonText, REJECT_LABEL } from '../view.js'

const SITE_SPEC: ConfirmSpec = {
  asker: { kind: 'site', origin: 'https://shop.eth', scoreLevel: 1 },
  verb: 'sign a message',
  code: 'SIGN_MESSAGE',
  facts: { headline: 'Sign a message', rows: [], chips: [] },
  operationScore: 'not rated',
  risk: 'low',
  body: { kind: 'shell' }
}

const registry = createOfficialRegistry()
const AGENT_CALL = callViewOf(registry, 'IPFS_0_1', 'add')

/** The two names the footer gives, as the person reads them. */
const namedIn = (note: string): string[] => /^Only (.+) and (.+) here answer$/u.exec(note)?.slice(1) ?? []

describe('the line over the buttons of a confirmation', () => {
  it('names the buttons of a site\'s sheet by the words they wear', () => {
    const view = viewOf('c1', SITE_SPEC, 'ask')
    expect(answerNote(view)).toBe('Only Reject and Sign here answer')
    expect(namedIn(answerNote(view))).toEqual([REJECT_LABEL, confirmButtonText({ ...view, doublePress: false })])
  })

  it('names the button an account chose for its sheet, with or without the pair of presses on it', () => {
    const view = viewOf('c1', { ...SITE_SPEC, confirmLabel: 'Pay with 2', risk: 'high' }, 'ask')
    expect(view.doublePress).toBe(true)
    expect(confirmButtonText(view)).toBe('Pay with 2 (press twice)')
    expect(answerNote(view)).toBe('Only Reject and Pay with 2 here answer')
  })

  it('names Allow on an AI agent\'s sheet, the word its button wears', () => {
    if (AGENT_CALL === null) throw new Error('no IPFS_0_1 add')
    const spec = agentConfirmSpec({ agent: 'Helper', call: AGENT_CALL, args: [new Uint8Array(3), 'a.txt'], why: 'Keep the note', decode: (decoder, payload) => decodeFacts(decoder, payload) })
    const view = viewOf('c2', spec, 'ask')
    expect(confirmButtonText({ ...view, doublePress: false })).toBe('Allow')
    expect(answerNote(view)).toBe('Only Reject and Allow here answer')
  })
})
