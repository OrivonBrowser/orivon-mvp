// The move of an earlier profile's model connections into the package's page, from files recorded with the code that wrote them: the browser's offer, the page taking it in, and
// what the earlier profile holds afterwards.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY } from '../../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../../integrations/host-offer-wire.js'
import { NotReady } from '../../../../main/integration-host/carry-offer.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { createCredentialVault } from '../../../../main/keyring/credential-vault.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { CARRY_VALUE, PAID_SETTING } from '../../carry-wire.js'
import { importCarried } from '../../integration/carry.js'
import { CONNECTIONS_NAME, PAID_NAME } from '../../integration/connection-store.js'
import { keyName } from '../../integration/key-store.js'
import { planName } from '../../integration/plan-adapter.js'
import type { KeptText } from '../../integration/storage.js'
import { CARRY_STATE, CONNECTIONS_FILE, CREDENTIALS_FILE, modelCarryOffer } from '../carry.js'
import type { ModelCarryDeps } from '../carry.js'

const FIXTURES = join(import.meta.dirname, 'fixtures')
let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orivon-model-carry-'))
  cpSync(FIXTURES, folder, { recursive: true })
})
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

interface Connection { id: string, kind: string, name: string, on?: boolean, model?: string }
const read = <T>(file: string): T => JSON.parse(readFileSync(join(folder, file), 'utf8')) as T
const earlier = (): Connection[] => read<{ connections: Connection[] }>(CONNECTIONS_FILE).connections
const idOf = (kind: string): string => earlier().find((each) => each.kind === kind)?.id ?? ''
const vaultIds = (): string[] => Object.keys(read<{ secrets: object }>(CREDENTIALS_FILE).secrets)

/** A seal that shows what it sealed, so a test reads it back. */
const seal = async (plain: Uint8Array): Promise<Uint8Array> => new TextEncoder().encode(`sealed:${new TextDecoder().decode(plain)}`)
const open = async (sealed: Uint8Array): Promise<Uint8Array> => sealed.slice('sealed:'.length)
const opened = (text: string): string => Buffer.from(text, 'base64').toString().replace(/^sealed:/, '')

function deps (over: Partial<ModelCarryDeps> = {}): { deps: ModelCarryDeps, retired: string[], refused: string[] } {
  const retired: string[] = []
  const refused: string[] = []
  const vault = createCredentialVault({ path: join(folder, CREDENTIALS_FILE), storage: createFakeKeyring(), platform: 'linux' })
  return { retired, refused, deps: { folder, vault: () => vault, seal, open, retire: (ids) => { retired.push(...ids) }, note: () => undefined, say: () => undefined, refuse: (why) => { refused.push(why) }, ...over } }
}

const storage = (held: Map<string, string> = new Map()): KeptText & { held: Map<string, string> } => ({
  held,
  get: (name) => held.get(name) ?? null,
  set: (name, value) => { held.set(name, value) },
  remove: (name) => { held.delete(name) }
})

/** The page's two requests, answered from the offer as the host's session answers them. */
function door (offer: HostOffer, extra: Record<string, string> = {}): Parameters<typeof importCarried>[0]['fetch'] {
  return async (input, init) => {
    if (input === OFFER_INDEX) return new Response(JSON.stringify({ files: [], values: { ...offer.offered.values, ...extra } }))
    if (input === OFFER_DONE) await offer.imported(JSON.parse(init?.body ?? '') as Imported)
    return new Response(null, { status: 204 })
  }
}

const offerOf = async (made: ModelCarryDeps): Promise<HostOffer> => {
  const answer = await modelCarryOffer(made)()
  if (answer === undefined || answer === OFFER_NOT_READY || 'failed' in answer) throw new Error('nothing offered')
  return answer
}

describe('the move of the earlier model connections into the package', () => {
  it('offers them in the order they were asked, the off one marked, every secret sealed and none in the clear', async () => {
    const [hosted, local, plan] = [idOf('openai'), idOf('ollama'), idOf('chatgpt-plan')]
    const offer = await offerOf(deps().deps)
    const text = offer.offered.values[CARRY_VALUE] ?? ''
    expect(text).not.toContain('sk-earlier-key')
    expect(text).not.toContain('refresh-earlier')
    const carry = JSON.parse(text) as { connections: Connection[], keys: Record<string, string>, plans: Record<string, string>, hostKey: string }
    expect(carry.connections.map((each) => [each.id, each.on])).toEqual([[plan, true], [hosted, true], [local, false]])
    expect(Object.keys(carry.keys)).toEqual([hosted])
    expect(opened(carry.keys[hosted] ?? '')).toBe('sk-earlier-key-0123456789')
    expect(opened(carry.plans[plan] ?? '')).toContain('refresh-earlier')
    expect(opened(carry.hostKey)).toContain('"d"')
    // Nothing leaves the profile before the page has said it holds it.
    expect(vaultIds()).toContain(hosted)
    expect(existsSync(join(folder, CONNECTIONS_FILE))).toBe(true)
  })

  it('leaves the profile only once the page holds it, keeping what the browser keeps for itself', async () => {
    const [hosted, plan] = [idOf('openai'), idOf('chatgpt-plan')]
    const made = deps()
    const offer = await offerOf(made.deps)
    const kept = storage()
    expect(await importCarried({ fetch: door(offer, { [PAID_SETTING]: 'true' }), kept, sleep: async () => undefined })).toBe('imported')
    expect((JSON.parse(kept.get(CONNECTIONS_NAME) ?? '') as { connections: Connection[] }).connections.map((each) => each.id)).toContain(hosted)
    expect(opened(kept.get(keyName(hosted)) ?? '')).toBe('sk-earlier-key-0123456789')
    expect(kept.get(planName(plan))).not.toBeNull()
    expect(kept.get(planName('chatgpt-plan-host'))).not.toBeNull()
    expect(kept.get(PAID_NAME)).toBe('on')
    expect(vaultIds()).toEqual(['site-model-ids'])
    expect(existsSync(join(folder, CONNECTIONS_FILE))).toBe(false)
    expect(made.retired).toHaveLength(3)
    expect(read(CARRY_STATE)).toEqual({ state: 'done' })
    expect(await modelCarryOffer(made.deps)()).toBeUndefined()
  })

  it('writes over nothing the page holds, and adds the earlier connections after its own', async () => {
    const hosted = idOf('openai')
    const offer = await offerOf(deps().deps)
    const own = JSON.stringify({ version: 1, connections: [{ id: 'model-000000000001' }] })
    const kept = storage(new Map([[CONNECTIONS_NAME, own], [keyName(hosted), 'the page\'s own']]))
    await importCarried({ fetch: door(offer), kept, sleep: async () => undefined })
    expect(kept.get(keyName(hosted))).toBe('the page\'s own')
    expect((JSON.parse(kept.get(CONNECTIONS_NAME) ?? '') as { connections: Connection[] }).connections[0]?.id).toBe('model-000000000001')
  })

  it('keeps everything when the page could not write it, and offers it again at the next start', async () => {
    const before = readFileSync(join(folder, CREDENTIALS_FILE), 'utf8')
    const made = deps()
    const offer = await offerOf(made.deps)
    const kept = storage()
    const full: KeptText = { ...kept, set: (name, value) => { if (name === CONNECTIONS_NAME) throw new Error('quota'); kept.set(name, value) } }
    expect(await importCarried({ fetch: door(offer), kept: full, sleep: async () => undefined })).toBe('held')
    expect(kept.held.size).toBe(0)
    expect(readFileSync(join(folder, CREDENTIALS_FILE), 'utf8')).toBe(before)
    expect(existsSync(join(folder, CONNECTIONS_FILE))).toBe(true)
    expect(made.refused).toEqual(['models-not-kept'])
    expect(await modelCarryOffer(made.deps)()).toBeDefined()
  })

  it('moves nothing, and says why, when a secret cannot be opened or sealed or a file cannot be read', async () => {
    const locked = deps({ vault: () => ({ read: async () => ({ state: 'refused' }), has: () => true, remove: async () => undefined }) })
    expect(await modelCarryOffer(locked.deps)()).toBeUndefined()
    expect(locked.refused).toEqual(['models-key-locked'])
    const mismatch = deps({ open: async () => new Uint8Array(1) })
    expect(await modelCarryOffer(mismatch.deps)()).toBeUndefined()
    expect(mismatch.refused).toEqual(['models-not-sealed'])
    writeFileSync(join(folder, CONNECTIONS_FILE), 'not json')
    const unread = deps()
    expect(await modelCarryOffer(unread.deps)()).toBeUndefined()
    expect(unread.refused).toEqual(['connections-unreadable'])
    expect(vaultIds()).toContain('site-model-ids')
  })

  it('waits while the browser cannot seal yet', async () => {
    const made = deps({ seal: async () => { throw new NotReady() } })
    expect(await modelCarryOffer(made.deps)()).toBe(OFFER_NOT_READY)
    expect(made.refused).toEqual([])
  })

  it('owes nothing on a profile that holds only what the browser keeps for itself', async () => {
    rmSync(join(folder, CONNECTIONS_FILE))
    writeFileSync(join(folder, CREDENTIALS_FILE), JSON.stringify({ version: 1, secrets: { 'site-model-ids': 'eA==' } }))
    expect(await modelCarryOffer(deps().deps)()).toBeUndefined()
  })
})
