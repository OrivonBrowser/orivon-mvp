import { describe, expect, it } from 'vitest'
import { requiresCallConfirmation } from '../../../standards/floors.js'
import { createOfficialRegistry, OFFICIAL_MODULES, OFFICIAL_MODULE_SHA256 } from '../../../standards/official/index.js'
import { validateModule } from '../../../standards/validate-module.js'
import { MAX_CONTENT_CHARS, MAX_TAG_CHARS, MAX_TAG_ITEMS, MAX_TAGS } from '../../sign-payloads/nostr.js'
import { MAX_PAYLOAD_CHARS, MAX_PLAINTEXT_BYTES } from '../../account.js'
import { createNostrCrypto } from '../../../packages/wallet/nostr/crypto.js'
import { NOSTR_REQUIRES } from '../nostr-code.js'
import { decodeBuiltin } from '../../../main/standards/builtin-decoders.js'

const registry = createOfficialRegistry()
const module = OFFICIAL_MODULES.find((entry) => entry.code === 'NOSTR_0_1')
if (module === undefined) throw new Error('NOSTR_0_1 is not an official module')
const event = { createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello' }
const PEER = 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'

describe('the NOSTR_0_1 module', () => {
  it('validates, is pinned, is a crypto module and names the decoder the browser registers', () => {
    expect(validateModule(module).ok).toBe(true)
    expect(OFFICIAL_MODULE_SHA256.NOSTR_0_1).toMatch(/^[0-9a-f]{64}$/)
    expect(module.kind).toBe('crypto')
    expect(module.decoder).toEqual({ kind: 'builtin', id: 'nostr-0-1' })
    expect(decodeBuiltin('nostr-0-1', new Uint8Array()).ok).toBe(false)
    expect(module.browserOnly).toBeUndefined()
  })

  it('puts the key in the addresses section at risk 3 and signing and encryption in the account section at risk 8', () => {
    expect(Object.keys(module.groups).sort()).toEqual(['encrypt', 'public-key', 'sign'])
    expect(module.groups['public-key']).toMatchObject({ risk: 3, section: 'addresses', words: 'Know your Nostr public key' })
    expect(module.groups.sign).toMatchObject({ risk: 8, section: 'account' })
    expect(module.groups.encrypt).toMatchObject({ risk: 8, section: 'account', words: 'Encrypt and read private messages' })
    expect([registry.riskOf('NOSTR_0_1', 'public-key'), registry.riskOf('NOSTR_0_1', 'sign'), registry.riskOf('NOSTR_0_1', 'encrypt')]).toEqual([3, 8, 8])
  })

  it('has four functions, and reading the key is the one that is not confirmed on every call', () => {
    expect(Object.keys(module.functions).sort()).toEqual(['getPublicKey', 'nip44Decrypt', 'nip44Encrypt', 'signEvent'])
    expect(module.functions.getPublicKey?.effect).toBe('local')
    for (const name of ['signEvent', 'nip44Encrypt', 'nip44Decrypt']) {
      expect(module.functions[name]?.effect, name).toBe('account')
      expect(registry.needsConfirmation('NOSTR_0_1', name), name).toBe(true)
    }
    expect(registry.needsConfirmation('NOSTR_0_1', 'getPublicKey')).toBe(false)
    expect(requiresCallConfirmation('addresses', 'local')).toBe(false)
    expect(Object.values(module.functions).map((fn) => fn.group).sort()).toEqual(['encrypt', 'encrypt', 'public-key', 'sign'])
  })

  it('shapes an event with the limits the Crypto enforces', () => {
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [event]).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, content: 'a'.repeat(MAX_CONTENT_CHARS) }]).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, content: 'a'.repeat(MAX_CONTENT_CHARS + 1) }]).ok).toBe(false)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, tags: Array.from({ length: MAX_TAGS }, () => ['t']) }]).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, tags: Array.from({ length: MAX_TAGS + 1 }, () => ['t']) }]).ok).toBe(false)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, tags: [Array.from({ length: MAX_TAG_ITEMS }, () => 't')] }]).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, tags: [Array.from({ length: MAX_TAG_ITEMS + 1 }, () => 't')] }]).ok).toBe(false)
    expect(registry.checkCall('NOSTR_0_1', 'signEvent', [{ ...event, tags: [['t', 'a'.repeat(MAX_TAG_CHARS + 1)]] }]).ok).toBe(false)
  })

  it('refuses an event with created_at, an id, a pubkey or a kind out of range', () => {
    const { createdAt, ...rest } = event
    expect(createdAt).toBe(1_700_000_000)
    for (const bad of [{ ...rest, created_at: 1 }, { ...event, id: 'a' }, { ...event, pubkey: 'a' }, { ...event, kind: 65_536 }, { ...event, kind: -1 }, { ...event, createdAt: -1 }, { ...event, kind: 1.5 }]) {
      expect(registry.checkCall('NOSTR_0_1', 'signEvent', [bad]).ok, JSON.stringify(bad)).toBe(false)
    }
  })

  it('shapes a private message with the limits of NIP-44', () => {
    expect(registry.checkCall('NOSTR_0_1', 'nip44Encrypt', [PEER, 'a'.repeat(MAX_PLAINTEXT_BYTES)]).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'nip44Encrypt', [PEER, 'a'.repeat(MAX_PLAINTEXT_BYTES + 1)]).ok).toBe(false)
    expect(registry.checkCall('NOSTR_0_1', 'nip44Decrypt', [PEER, 'A'.repeat(MAX_PAYLOAD_CHARS)]).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'nip44Decrypt', [PEER, 'A'.repeat(MAX_PAYLOAD_CHARS + 1)]).ok).toBe(false)
    expect(registry.checkCall('NOSTR_0_1', 'nip44Decrypt', [PEER + '00', 'A']).ok).toBe(false)
    expect(registry.checkCall('NOSTR_0_1', 'getPublicKey', []).ok).toBe(true)
    expect(registry.checkCall('NOSTR_0_1', 'getPublicKey', [1]).ok).toBe(false)
  })

  it('has results the Crypto and the Account can fill: the key, the signed event, the text', () => {
    const fields = { id: 'a'.repeat(64), pubkey: 'b'.repeat(64), createdAt: 1, kind: 1, tags: [['t', 'x']], content: 'c', sig: 'd'.repeat(128) }
    expect(registry.checkResult('NOSTR_0_1', 'signEvent', fields).ok).toBe(true)
    expect(registry.checkResult('NOSTR_0_1', 'signEvent', { ...fields, extra: 1 }).ok).toBe(false)
    expect(registry.checkResult('NOSTR_0_1', 'getPublicKey', { hex: 'b'.repeat(64), npub: `npub1${'q'.repeat(58)}` }).ok).toBe(true)
    expect(registry.checkResult('NOSTR_0_1', 'nip44Encrypt', 'A'.repeat(MAX_PAYLOAD_CHARS)).ok).toBe(true)
    expect(registry.checkResult('NOSTR_0_1', 'nip44Decrypt', 'a'.repeat(MAX_PLAINTEXT_BYTES)).ok).toBe(true)
  })

  it('names the same code and scheme as the Crypto', () => {
    const crypto = createNostrCrypto()
    expect(crypto.code).toBe(module.code)
    expect(NOSTR_REQUIRES.scheme).toBe('secp256k1-schnorr')
  })
})
