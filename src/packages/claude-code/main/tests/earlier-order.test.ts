// The order of an earlier version's Claude Code connection leaving: a start drops its folder, record and row while the package is not added, and the model and effort the person chose stay in
// their file until the package's page, added weeks and several starts later, holds them. Over the real drop, the real door and the real page half.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { carryOffer, stateFileOf } from '../../../../main/integration-host/carry-offer.js'
import { isFileCarry } from '../../../../main/shipped-bundle/packet.js'
import { carryChoices } from '../../integration/carry.js'
import { createSettings } from '../../integration/settings.js'
import { dropEarlierConnection } from '../earlier.js'
import { CLAUDE_CODE_PACKET } from '../index.js'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

const unused = async (): Promise<Uint8Array> => await Promise.reject(new Error('no secret is carried'))

/** The door as one start of the browser makes it from the packet's listing. */
function doorOf (folder: string): () => Promise<HostOffer | undefined> {
  const files = (CLAUDE_CODE_PACKET.carries ?? []).filter(isFileCarry)
  const maker = carryOffer({
    folder, files: files.map((carry) => carry.file), secrets: [], state: stateFileOf(files[0]?.to ?? ''),
    vault: () => { throw new Error('no vault') }, seal: unused, open: unused,
    note: () => {}, say: () => {}, refuse: () => {}, held: () => {}, apart: () => {}, waiting: () => {}
  })
  return async () => await maker() as HostOffer | undefined
}

/** The page's `fetch` over that door. */
function pageFetch (door: () => Promise<HostOffer | undefined>): Parameters<typeof carryChoices>[0]['fetch'] {
  let offer: HostOffer | undefined
  return async (input, init) => {
    const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body })
    if (input === OFFER_INDEX) {
      offer = await door()
      return offer === undefined ? answer({}, 404) : answer(offer.offered)
    }
    if (input === OFFER_DONE) { await offer?.imported(JSON.parse(init?.body ?? '')); return answer({}, 204) }
    if (input.startsWith(OFFER_FILE)) {
      const read = await offer?.read(decodeURIComponent(input.slice(input.indexOf('path=') + 5)))
      return read === undefined ? answer({}, 404) : { ok: true, status: 200, json: async () => await new Response(read).json() }
    }
    return answer({}, 404)
  }
}

const memory = (): Parameters<typeof createSettings>[0] => {
  const held = new Map<string, string>()
  return { getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) }, removeItem: (key) => { held.delete(key) } }
}

describe('an earlier version\'s connection, when the person adds the package later', () => {
  it('still gives the page the model and effort chosen, after starts that dropped the rest, and only then removes their file', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-claude-order-'))
    folders.push(folder)
    const file = join(folder, 'claude-code-connection.json')
    writeFileSync(file, JSON.stringify({ version: 1, connectedAt: 5, model: 'opus', effort: 'high' }))
    for (let start = 0; start < 3; start++) {
      dropEarlierConnection({ folder, retireRows: () => {}, say: () => {} })()
      doorOf(folder)
    }
    expect(existsSync(file)).toBe(true)
    const settings = createSettings(memory())
    expect(await carryChoices({ fetch: pageFetch(doorOf(folder)), settings, sleep: async () => {} })).toBe('imported')
    expect([settings.model(), settings.effort()]).toEqual(['opus', 'high'])
    expect(existsSync(file)).toBe(false)
  })
})
