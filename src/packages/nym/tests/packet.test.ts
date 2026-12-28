import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { listedFiles } from '../../../main/shipped-bundle/listed-files.js'
import { PACKAGE_PREFERENCES_DIR } from '../../../main/launch/package-preferences.js'
import { createInstalledIcons } from '../../../main/integrations/installed-icons.js'
import { builtIn, installed, seeded } from '../../../main/integrations/tests/support.js'
import { carriedPacketsOf } from '../../../main/preinstalled/listed.js'
import type { ListedSite } from '../../../main/preinstalled/listed.js'
import { lookOf } from '../../../main/preinstalled/look.js'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import { NYM_DECLARATION } from '../declaration.js'
import { NYM_PACKET } from '../listing.js'
import { packet } from '../packet.js'
import { checkedPin, NYM_PINS } from '../pins.js'
import { answerOf, askOf } from '../gui-channel.js'
import { NYM_GUI_PAGE } from '../gui/page.js'
import { IDS } from '../gui/ids.js'
import { mixOptionsFor } from '../settings.js'

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

describe('the Nym packet', () => {
  it('holds the pages, the client and its licences, and a manifest that lists every file but the entry', () => {
    const pages = packet.pages
    const paths = [...Object.keys(pages), ...Object.keys(packet.scripts)].map((path) => path.slice(1))
    expect(paths).toEqual(expect.arrayContaining(['index.html', 'nym.html', 'nym.png', 'smolmix_wasm.js', 'smolmix_wasm_bg.wasm', 'nym.LICENSE.txt', 'nym.THIRD_PARTY_LICENSES.txt', 'page.js', 'tunnel-worker.js', 'gui.js']))
    const manifest = JSON.parse(packet.manifest(paths)) as { assets: string[], entry: string }
    expect(manifest.assets).toEqual(paths.filter((path) => path !== 'index.html'))
    expect(manifest.entry).toBe('index.html')
  })

  it('declares one tunnel that carries streams and datagrams, which the browser reads as any site\'s', async () => {
    const pages: Record<string, string> = { '/index.html': '<!doctype html>', '/nym.html': '<!doctype html>', '/page.js': '//', '/nym.png': 'x' }
    const files = new Map(Object.entries({ ...pages, '/.well-known/orivon.json': packet.manifest(Object.keys(pages).map((path) => path.slice(1))) }).map(([path, text]) => [path, new TextEncoder().encode(text)] as const))
    const read = await listedFiles(originOf(NYM_PACKET), files)
    if (!read.ok) throw new Error(read.reason)
    expect(read.manifest.id).toBe('orivon.nym')
    expect(read.manifest.package).toMatchObject({ gui: 'nym.html', guiHost: 'nym' })
    expect(read.manifest.integrations).toMatchObject([{ type: 'tunnel', id: 'nym', hosting: 'page', kinds: ['tcp', 'udp'], capabilities: { net: { https: { connect: ['*:*'] } } } }])
    expect(NYM_DECLARATION.entry).toBe('index.html')
  })

  it('keeps its image beside its row while the files are the ones the build pins, and only then', async () => {
    const origin = originOf(NYM_PACKET)
    const image = packet.pages['/nym.png'] as Uint8Array
    const pages: Record<string, string | Uint8Array> = { '/index.html': '<!doctype html>', '/nym.html': '<!doctype html>', '/page.js': '//', '/nym.png': image }
    const files = new Map(Object.entries({ ...pages, '/.well-known/orivon.json': packet.manifest(Object.keys(pages).map((path) => path.slice(1))) }).map(([path, content]) => [path, typeof content === 'string' ? new TextEncoder().encode(content) : content] as const))
    const read = await listedFiles(origin, files)
    if (!read.ok) throw new Error(read.reason)
    const carried = carriedPacketsOf([{ site: { ...NYM_PACKET, folder: 'nym', bundleHash: read.bundleHash }, read: async () => files } as unknown as ListedSite])
    const look = lookOf(origin, read.manifest, read.listed)
    const drawn = async (at: string, tree: string): Promise<number> => (await createInstalledIcons(
      { pinnedHash: async () => tree, readFile: async () => image, readFetched: async () => image }, carried, async () => look
    ).urlsFor(seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1'), installed(NYM_DECLARATION, BROWSER_SCOPE, at)))).size
    expect(await drawn(origin, read.bundleHash)).toBe(1)
    expect(await drawn(origin, 'sha256:another-update')).toBe(0)
    expect(await drawn('https://nym.example', read.bundleHash)).toBe(0)
  })

  it('refuses a client file that is missing or is not the pinned one', () => {
    const pin = NYM_PINS[0]!
    expect(() => checkedPin(pin, () => undefined, sha)).toThrow(`resources/nym-tunnel/${pin.name} is missing`)
    expect(() => checkedPin(pin, () => new Uint8Array(pin.bytes), sha)).toThrow('not the pinned one')
  })

  it('takes over the earlier built-in tunnel\'s key, its profile session and its level, and starts in use', () => {
    expect(NYM_PACKET.carries).toEqual([{ tunnel: 'nym', session: 'tunnel-profile', to: 'nym' }, { setting: 'network.nym.privacy', to: 'nym' }, { keeps: 'network.nym.enabled' }])
    expect(NYM_PACKET.starts).toEqual({ nym: { active: true } })
    expect(NYM_PACKET.preferenceFiles).toEqual(['nym-privacy.json'])
    expect(PACKAGE_PREFERENCES_DIR).toBe('package-preferences')
  })

  it('has a page with the elements its script draws into', () => {
    for (const id of Object.values(IDS)) expect(NYM_GUI_PAGE).toContain(`id="${id}"`)
  })
})

describe('the levels', () => {
  it('leaves the steady stream out of balanced and keeps the loop cover traffic; strongest is Nym\'s default', () => {
    expect(mixOptionsFor('balanced')).toEqual({ disablePoissonTraffic: true, disableCoverTraffic: false })
    expect(mixOptionsFor('strongest')).toEqual({ disablePoissonTraffic: false, disableCoverTraffic: false })
  })
})

describe('the channel between the package\'s page and the hidden page', () => {
  it('takes a look and a level, and nothing else', () => {
    expect(askOf({ id: 'a', type: 'view' })).toEqual({ id: 'a', type: 'view' })
    expect(askOf({ id: 'a', type: 'privacy', value: 'strongest' })).toEqual({ id: 'a', type: 'privacy', value: 'strongest' })
    for (const bad of [null, { id: '', type: 'view' }, { id: 'a', type: 'privacy', value: 'none' }, { id: 'a', type: 'stop' }]) expect(askOf(bad)).toBeUndefined()
  })

  it('reads an answer that is a whole view', () => {
    const view = { privacy: 'balanced', open: 1, connecting: 0, state: 'ready' }
    expect(answerOf({ id: '', view })).toEqual({ id: '', view })
    for (const bad of [{ id: '', view: { ...view, open: -1 } }, { id: '', view: { ...view, state: 'x' } }, { view }]) expect(answerOf(bad)).toBeUndefined()
  })
})
