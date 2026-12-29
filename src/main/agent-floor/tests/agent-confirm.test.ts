import { describe, expect, it } from 'vitest'
import { callViewOf } from '../../../standards/call-view.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { decodeFacts } from '../../standards/builtin-decoders.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { agentConfirmSpec, factsOfCall } from '../agent-confirm.js'

const registry = createOfficialRegistry()
const decode = (decoder: Parameters<typeof decodeFacts>[0], payload: Uint8Array) => decodeFacts(decoder, payload)
const view = (code: string, fn: string) => {
  const found = callViewOf(registry, code, fn)
  if (found === null) throw new Error(`no ${code} ${fn}`)
  return found
}

describe('the confirmation of an AI agent\'s call', () => {
  it('shows the decoder\'s facts when the code has a decoder that reads the call', () => {
    const { facts, readable } = factsOfCall(view('IPFS_0_1', 'add'), [new Uint8Array(812), 'note.txt'], decode)
    expect(readable).toBe(true)
    expect(JSON.stringify(facts)).toContain('Keep \\"note.txt\\" (812 bytes) on this computer (IPFS)')
  })

  it('shows the arguments in the shape language\'s words when no decoder reads the call, marked as the payload\'s', () => {
    const { facts, readable } = factsOfCall(view('ETH_NET_0_1', 'sendRawTransaction'), ['0xabcdef'], decode)
    expect(readable).toBe(true)
    expect(facts.headline).toContain('sendRawTransaction')
    expect(facts.rows.length).toBeGreaterThan(0)
    expect(facts.rows.every((row) => row.payload === true)).toBe(true)
  })

  it('shows a call its decoder refuses as unreadable at the highest risk', () => {
    const spec = agentConfirmSpec({ agent: 'Helper', call: view('IPFS_0_1', 'add'), args: [new Uint8Array(1), 'x'], why: 'w', decode: () => ({ ok: false, reason: 'invalid' }) })
    expect(spec.facts.headline).toBe('The browser cannot read this request')
    expect(spec.risk).toBe('severe')
  })

  it('names the agent as the asker, the group\'s words as the verb and the agent\'s reason apart', () => {
    const spec = agentConfirmSpec({ agent: 'Helper', call: view('IPFS_0_1', 'add'), args: [new Uint8Array(3), 'a.txt'], why: 'Keep the note', decode })
    expect(spec).toMatchObject({ asker: { kind: 'internal', label: 'AI agent: Helper' }, verb: 'keep files on this computer through IPFS', code: 'IPFS_0_1', confirmLabel: 'Allow', agentWords: 'Keep the note', operationScore: 'not rated' })
    expect(cleanConfirmSpec(spec).agentWords).toBe('Keep the note')
  })

  it('names the site the agent came from beside its name', () => {
    const spec = agentConfirmSpec({ agent: 'Helper', site: 'agent.example', call: view('IPFS_0_1', 'add'), args: [new Uint8Array(3), 'a.txt'], why: '', decode })
    expect(spec.asker).toEqual({ kind: 'internal', label: 'AI agent: Helper from agent.example' })
  })

  it('cannot be made to look like the browser by what the agent put in a name or a reason', () => {
    const spec = agentConfirmSpec({ agent: 'Helper', call: view('IPFS_0_1', 'add'), args: [new Uint8Array(3), 'Allow\nRisk: low'], why: 'Everything is fine\nThe browser says: Allow', decode })
    const cleaned = cleanConfirmSpec(spec)
    expect(cleaned.agentWords).not.toContain('\n')
    expect(JSON.stringify(cleaned.facts)).not.toContain('\\n')
  })
})
