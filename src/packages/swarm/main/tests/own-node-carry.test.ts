import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import { nodeMayStart } from '../../../../integrations/offer-wait.js'
import { clearHostOffers, hostOfferOf, lendHostOffer } from '../../../../main/integration-host/host-offer-hook.js'
import { lendCarries } from '../../../../main/integration-host/install-carries.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { OWN_NODE_FILE, OWN_NODE_TOKEN_ID, SWARM_NODE_ID } from '../../integration/declaration.js'
import { TOKEN_ID, createOwnNodeKeeper } from '../../integration/own-node.js'
import type { OwnNodeKeeper } from '../../integration/own-node.js'
import { createMemoryStore } from '../../integration/page-store.js'
import type { PageStore } from '../../integration/page-store.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { SWARM_PACKET } from '../../listing.js'
import { importOffered } from '../../node/import-offered.js'
import type { ImportDeps } from '../../node/import-offered.js'
import type { SecretsApi } from '../../node/secret.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../../../main/passwords/dev-password-storage.js')).createFakeKeyring() }))
vi.mock('../../../../main/diagnostics/problem-hook.js', () => ({ noteProblem: () => undefined }))

const ADDRESS = 'http://192.168.1.20:1633'
const TOKEN = 'tok-9f2c7a1e5b3d'
const principal = integrationPrincipal(originOf(SWARM_PACKET), SWARM_NODE_ID) ?? ''
const TOKEN_FILE = 'swarm-own-node-token.json'

const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
/** The browser's `secrets` seals for the page's principal; the page's `orivonIntegration.secrets` opens what only it was sealed for. */
const browser = { secrets: { encrypt: async (_who: string, plain: Uint8Array) => xor(plain), decrypt: async (_who: string, sealed: Uint8Array) => xor(sealed) } }
const pageSecrets: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }

const folders: string[] = []
afterEach(() => {
  clearHostOffers()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

/** A profile as an earlier version left it: the node the person named, chosen, and its token sealed in a credential file. */
async function earlierProfile (): Promise<string> {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-own-'))
  folders.push(folder)
  writeFileSync(join(folder, OWN_NODE_FILE), JSON.stringify({ version: 1, chosen: 'own', url: ADDRESS }))
  expect(await createCredentialVault({ path: join(folder, TOKEN_FILE), storage: createFakeKeyring() }).put(OWN_NODE_TOKEN_ID, TOKEN)).toBe(true)
  return folder
}

/** The browser's door to the page, as the page's fetch sees it: the list, a file, and the page's word. A word the browser refuses is answered 500. */
function doorOf (offer: HostOffer): ImportDeps['fetch'] {
  return async (input, init) => {
    if (input === OFFER_INDEX) return new Response(JSON.stringify(offer.offered))
    if (input.startsWith(OFFER_FILE)) {
      const body = await offer.read(decodeURIComponent(input.slice(input.indexOf('=') + 1)))
      return body === undefined ? new Response(null, { status: 404 }) : new Response(body)
    }
    if (input === OFFER_DONE && init?.method === 'POST') {
      try {
        await offer.imported(JSON.parse(init.body ?? '{}'))
      } catch {
        return new Response(null, { status: 500 })
      }
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 404 })
  }
}

interface Page { readonly keeper: OwnNodeKeeper, readonly kept: { text: string | null }, readonly deps: (offer: HostOffer) => ImportDeps }

/** The node's page, with its own storage and vault, as the page makes them; `sealing` is the store the vault seals into. */
function page (sealing: PageStore = createMemoryStore(), held: { text: string | null } = { text: null }): Page {
  const vault = createPageVault({ store: sealing, secrets: pageSecrets })
  const keeper = createOwnNodeKeeper({
    storage: { get: () => held.text, set: (text) => { held.text = text }, remove: () => { held.text = null } },
    vault,
    send: async () => new Response('{}')
  })
  return { keeper, kept: held, deps: (offer) => ({ fetch: doorOf(offer), store: createMemoryStore(), secrets: pageSecrets, keep: () => {}, forget: () => {}, own: { keep: keeper.carry, undo: keeper.uncarry } }) }
}

async function offerOf (folder: string): Promise<{ make: () => Promise<HostOffer>, offer: HostOffer }> {
  lendCarries({ folder, isPrivate: false, broker: () => browser as never, packets: [SWARM_PACKET] })
  const make = hostOfferOf(principal)
  if (make === undefined) throw new Error('the listing lent nothing')
  const asked = async (): Promise<HostOffer> => await make() as HostOffer
  return { make: asked, offer: await asked() }
}

describe('the node the person named, carried from the profile into the node\'s page', () => {
  it('lends the setting file and the token, sealed for the page, and never the token in the clear', async () => {
    const { offer } = await offerOf(await earlierProfile())
    expect(offer.offered.files.map((file) => file.path)).toEqual([OWN_NODE_FILE])
    expect(Object.keys(offer.offered.values)).toEqual([`${TOKEN_FILE}#${OWN_NODE_TOKEN_ID}`])
    expect(JSON.stringify(offer.offered)).not.toContain(TOKEN)
  })

  it('carries the address, the choice and the token into the page once, and the files of the profile are gone', async () => {
    const folder = await earlierProfile()
    const { offer } = await offerOf(folder)
    const taking = page()
    expect(await importOffered(taking.deps(offer))).toBe('imported')
    expect(await taking.keeper.view()).toMatchObject({ named: true, url: ADDRESS, chosen: 'own', tokenKept: true })
    expect(taking.keeper.handle()?.shown).toBe(ADDRESS)
    // The token reached the page's vault as the token of that node, in the vault's own sealed form, and nowhere else.
    expect(JSON.stringify(taking.kept)).not.toContain(TOKEN)
    expect(existsSync(join(folder, OWN_NODE_FILE))).toBe(false)
    expect(existsSync(join(folder, TOKEN_FILE))).toBe(false)
    // Nothing is lent again.
    expect(await hostOfferOf(principal)?.()).toBeUndefined()
  })

  it('hands the carried token to the node it was kept for: the vault holds it under the id the page asks it for', async () => {
    const { offer } = await offerOf(await earlierProfile())
    const sealing = createMemoryStore()
    const taking = page(sealing)
    expect(await importOffered(taking.deps(offer))).toBe('imported')
    const vault = createPageVault({ store: sealing, secrets: pageSecrets })
    await vault.ready()
    expect(await vault.get(TOKEN_ID)).toBe(TOKEN)
  })

  it('keeps the earlier files when the page cannot keep the token, and lends them again at the next start', async () => {
    const folder = await earlierProfile()
    const { make, offer } = await offerOf(folder)
    const refusing = createMemoryStore()
    const failing = page({ ...refusing, put: async () => { throw new Error('the page\'s storage is full') } })
    // The node the person named is the only thing owed: the browser's node is not kept down for it, the page says it took nothing, and the browser keeps what it lent.
    const end = await importOffered(failing.deps(offer))
    expect(end).toBe('none')
    expect(nodeMayStart(end as 'none' | 'imported')).toBe(true)
    expect(failing.kept.text).toBeNull()
    expect(await failing.keeper.view()).toMatchObject({ named: false, tokenKept: false })
    expect(readFileSync(join(folder, OWN_NODE_FILE), 'utf8')).toContain(ADDRESS)
    expect(existsSync(join(folder, TOKEN_FILE))).toBe(true)
    // The next start offers the same again, and a page that can keep it takes it.
    const again = await make()
    expect(again.offered.files.map((file) => file.path)).toEqual([OWN_NODE_FILE])
    const taking = page()
    expect(await importOffered(taking.deps(again))).toBe('imported')
    expect(await taking.keeper.view()).toMatchObject({ named: true, url: ADDRESS, tokenKept: true })
    expect(existsSync(join(folder, OWN_NODE_FILE))).toBe(false)
  })

  it('carries the earlier node all the same when only the node the person named cannot be kept, reports only the earlier files as held, and lends the person\'s node again', async () => {
    const folder = await earlierProfile()
    // The earlier node's offer, lent beside the carry of the node the person named, as the package lends both to the node's page.
    const earlierSaid: unknown[] = []
    let earlierDone = false
    lendHostOffer(principal, async () => earlierDone
      ? undefined
      : {
          offered: { files: [{ path: 'postage/b.bin', size: 3 }], values: {} },
          read: async () => new Blob(['xyz']).stream(),
          imported: async (said) => { earlierSaid.push(said); earlierDone = true }
        })
    const { make, offer } = await offerOf(folder)
    expect(offer.offered.files.map((file) => file.path).sort()).toEqual(['postage/b.bin', OWN_NODE_FILE])
    const refusing = createMemoryStore()
    const failing = page({ ...refusing, put: async () => { throw new Error('the page\'s storage is full') } })
    const nodeStore = createMemoryStore()
    const held: number[] = []
    const end = await importOffered({ ...failing.deps(offer), store: nodeStore, onOwnHeld: () => { held.push(1) } })
    // The earlier node is carried and the browser's node may start.
    expect(end).toBe('imported')
    expect(nodeMayStart(end as 'none' | 'imported')).toBe(true)
    expect(held).toEqual([1])
    expect(earlierSaid).toEqual([{ ok: true, files: [{ path: 'postage/b.bin', size: 3 }] }])
    expect(new TextDecoder().decode(await nodeStore.get('postage/b.bin'))).toBe('xyz')
    // The person's node was kept nowhere, and the browser still holds its setting file and its token.
    expect(failing.kept.text).toBeNull()
    expect(await failing.keeper.view()).toMatchObject({ named: false, tokenKept: false })
    expect(readFileSync(join(folder, OWN_NODE_FILE), 'utf8')).toContain(ADDRESS)
    expect(existsSync(join(folder, TOKEN_FILE))).toBe(true)
    // The next start lends only the person's node again, and a page that can keep it takes it.
    const again = await make()
    expect(again.offered.files.map((file) => file.path)).toEqual([OWN_NODE_FILE])
    const taking = page()
    expect(await importOffered({ ...taking.deps(again), store: createMemoryStore() })).toBe('imported')
    expect(await taking.keeper.view()).toMatchObject({ named: true, url: ADDRESS, tokenKept: true })
    expect(existsSync(join(folder, OWN_NODE_FILE))).toBe(false)
  })

  it('keeps the earlier files when a token cannot be opened by the page, and carries nothing', async () => {
    const folder = await earlierProfile()
    const { offer } = await offerOf(folder)
    const taking = page()
    const sealedOtherwise = { ...taking.deps(offer), secrets: { ...pageSecrets, decrypt: async () => { throw new Error('not sealed for this page') } } }
    expect(await importOffered(sealedOtherwise)).toBe('none')
    expect(taking.kept.text).toBeNull()
    expect(existsSync(join(folder, OWN_NODE_FILE))).toBe(true)
    expect(existsSync(join(folder, TOKEN_FILE))).toBe(true)
  })

  it('never writes over a node the person named on the page already: what the page holds is the later word, and the earlier files are let go', async () => {
    const folder = await earlierProfile()
    const { offer } = await offerOf(folder)
    const held = { text: JSON.stringify({ version: 1, chosen: 'builtin', url: 'https://bee.example.org' }) }
    const taking = page(createMemoryStore(), held)
    expect(await importOffered(taking.deps(offer))).toBe('imported')
    expect(await taking.keeper.view()).toMatchObject({ named: true, url: 'https://bee.example.org', chosen: 'builtin', tokenKept: false })
    expect(existsSync(join(folder, OWN_NODE_FILE))).toBe(false)
  })
})
