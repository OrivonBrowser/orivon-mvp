import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../../broker/policy/principal.js'
import { OFFER_NOT_READY } from '../../../../../integrations/host-offer-wire.js'
import { setProblemNoter } from '../../../../../main/diagnostics/problem-hook.js'
import type { NewProblem } from '../../../../../main/diagnostics/problem-notes.js'
import { clearHostOffers, hostOfferOf } from '../../../../../main/integration-host/host-offer-hook.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { IPFS_NODE_DECLARATION_ID } from '../../../node/declaration.js'
import { lendPreviousNode } from '../install-move.js'
import { PREVIOUS_FOLDER, PREVIOUS_KEY_FILE, PREVIOUS_KEY_ID, WAITING_WORDS } from '../previous-node.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))

const ORIGIN = 'https://ipfs.example'
const principal = integrationPrincipal(ORIGIN, IPFS_NODE_DECLARATION_ID)!
const broker = (): undefined => undefined

let folder: string | undefined
afterEach(() => {
  clearHostOffers()
  setProblemNoter(() => undefined)
  if (folder !== undefined) rmSync(folder, { recursive: true, force: true })
  folder = undefined
})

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

  it('answers "not ready" and tells the report once while the browser cannot seal, then lends the files and the key once it can', async () => {
    folder = mkdtempSync(join(tmpdir(), 'orivon-install-move-'))
    mkdirSync(join(folder, PREVIOUS_FOLDER), { recursive: true })
    writeFileSync(join(folder, PREVIOUS_FOLDER, 'blocks.db'), 'blocks')
    expect(await createCredentialVault({ path: join(folder, PREVIOUS_KEY_FILE), storage: createFakeKeyring() }).put(PREVIOUS_KEY_ID, 'ab'.repeat(24))).toBe(true)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    let live: { secrets: { encrypt: (principal: string, plain: Uint8Array) => Promise<Uint8Array>, decrypt: (principal: string, sealed: Uint8Array) => Promise<Uint8Array> } } | undefined
    lendPreviousNode({ folder, isPrivate: false, origin: ORIGIN, broker: () => live as unknown as ReturnType<Parameters<typeof lendPreviousNode>[0]['broker']> })
    const make = hostOfferOf(principal)!
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(noted).toEqual([{ area: 'ipfs-node-move', code: 'waiting', summary: WAITING_WORDS }])
    live = { secrets: { encrypt: async (_principal, plain) => plain.map((byte) => byte ^ 0x5a), decrypt: async (_principal, sealed) => sealed.map((byte) => byte ^ 0x5a) } }
    const offer = await make()
    expect(offer).toMatchObject({ offered: { files: [{ path: 'blocks.db', size: 6 }] } })
  })
})
