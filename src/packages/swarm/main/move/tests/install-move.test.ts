import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { OFFER_NOT_READY } from '../../../../../integrations/host-offer-wire.js'
import { clearHostOffers, hostOfferOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { SWARM_NODE_ID } from '../../../integration/declaration.js'
import { sealKey } from '../../../node/keystore.js'
import { lendPreviousNode } from '../install-move.js'
import { HELD_WORDS, NOT_MOVED_WORDS, PREVIOUS_FOLDER, PREVIOUS_KEY_FILE, WAITING_WORDS } from '../previous-node.js'
import { PREVIOUS_KEY_ID } from '../previous-key.js'

const noted = vi.hoisted(() => [] as Array<{ area: string, code?: string, summary: string }>)
vi.mock('electron', async () => ({ safeStorage: (await import('../../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))
vi.mock('../../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { noted.push(problem); return undefined } }))

const ORIGIN = 'https://swarm.example'
const principal = integrationPrincipal(ORIGIN, SWARM_NODE_ID)!
const broker = (): undefined => undefined

afterEach(() => { clearHostOffers(); noted.length = 0 })

describe('lending the earlier node to the node page', () => {
  it('lends it to the node declaration\'s principal in a profile', () => {
    lendPreviousNode({ folder: '/profile', isPrivate: false, origin: ORIGIN, broker })
    expect(hostOfferOf(principal)).toBeTypeOf('function')
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'other')!)).toBeUndefined()
  })

  it('moves nothing in a private session, and nothing without a profile folder', () => {
    lendPreviousNode({ folder: '/profile', isPrivate: true, origin: ORIGIN, broker })
    lendPreviousNode({ folder: undefined, isPrivate: false, origin: ORIGIN, broker })
    expect(hostOfferOf(principal)).toBeUndefined()
  })

  it('reports a move it cannot go on with in fixed words and a short code, never a path or a secret', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-lend-'))
    try {
      mkdirSync(join(folder, PREVIOUS_FOLDER, 'postage'), { recursive: true })
      writeFileSync(join(folder, PREVIOUS_FOLDER, 'postage', 'batch.bin'), 'stamps')
      lendPreviousNode({ folder, isPrivate: false, origin: ORIGIN, broker: () => ({ secrets: { encrypt: async (_who: unknown, plain: Uint8Array) => plain, decrypt: async (_who: unknown, sealed: Uint8Array) => sealed } as never }) })
      expect(await hostOfferOf(principal)?.()).toEqual({ failed: 'no-key-found' })
      expect(noted).toEqual([{ area: 'swarm-node-move', code: 'no-key-found', summary: NOT_MOVED_WORDS }])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('reports a copy the page could not finish in its own fixed words and the closed code, records nothing, and lends the files again', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-lend-'))
    try {
      const password = 'ab'.repeat(24)
      mkdirSync(join(folder, PREVIOUS_FOLDER, 'keys'), { recursive: true })
      writeFileSync(join(folder, PREVIOUS_FOLDER, 'keys', 'swarm.key'), await sealKey(Uint8Array.from(Buffer.from('11'.repeat(32), 'hex')), password))
      expect(await createCredentialVault({ path: join(folder, PREVIOUS_KEY_FILE), storage: createFakeKeyring() }).put(PREVIOUS_KEY_ID, password)).toBe(true)
      lendPreviousNode({ folder, isPrivate: false, origin: ORIGIN, broker: () => ({ secrets: { encrypt: async (_who: unknown, plain: Uint8Array) => plain, decrypt: async (_who: unknown, sealed: Uint8Array) => sealed } as never }) })
      const make = hostOfferOf(principal)!
      const offer = await make()
      await (offer as { imported: (said: { ok: false }) => Promise<void> }).imported({ ok: false })
      expect(noted).toEqual([{ area: 'swarm-node-move', code: 'page-did-not-import', summary: HELD_WORDS }])
      expect(HELD_WORDS).not.toMatch(/\/|\\|[0-9a-f]{32}/)
      expect(await make()).toMatchObject({ offered: { files: [{ path: 'keys/swarm.key' }] } })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('answers "not ready" and tells the report once while the browser cannot seal, then lends the files and the sealed password once it can', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-lend-'))
    try {
      const password = 'ab'.repeat(24)
      mkdirSync(join(folder, PREVIOUS_FOLDER, 'keys'), { recursive: true })
      writeFileSync(join(folder, PREVIOUS_FOLDER, 'keys', 'swarm.key'), await sealKey(Uint8Array.from(Buffer.from('11'.repeat(32), 'hex')), password))
      expect(await createCredentialVault({ path: join(folder, PREVIOUS_KEY_FILE), storage: createFakeKeyring() }).put(PREVIOUS_KEY_ID, password)).toBe(true)
      let live: { secrets: { encrypt: (principal: string, plain: Uint8Array) => Promise<Uint8Array>, decrypt: (principal: string, sealed: Uint8Array) => Promise<Uint8Array> } } | undefined
      lendPreviousNode({ folder, isPrivate: false, origin: ORIGIN, broker: () => live as unknown as ReturnType<Parameters<typeof lendPreviousNode>[0]['broker']> })
      const make = hostOfferOf(principal)!
      expect(await make()).toBe(OFFER_NOT_READY)
      expect(await make()).toBe(OFFER_NOT_READY)
      expect(noted).toEqual([{ area: 'swarm-node-move', code: 'waiting', summary: WAITING_WORDS }])
      live = { secrets: { encrypt: async (_principal, plain) => plain.map((byte) => byte ^ 0x5a), decrypt: async (_principal, sealed) => sealed.map((byte) => byte ^ 0x5a) } }
      const offer = await make()
      expect(offer).toMatchObject({ offered: { files: [{ path: 'keys/swarm.key' }], values: { 'key-secret': expect.any(String) } } })
      expect(JSON.stringify(offer)).not.toContain(password)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
