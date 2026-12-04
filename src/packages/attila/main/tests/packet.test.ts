// test:changed reads src/packages/ scripts/build/ src/main/preinstalled/ src/main/integrations/
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS, PACKAGE_LIMITS } from '../../../../contracts/index.js'
import type { Integration } from '../../../../contracts/index.js'
import { PREINSTALLED_PACKETS } from '../../../../main/preinstalled/packets.js'
import { originOf } from '../../../../main/preinstalled/snapshot.js'
import { createInstalledIcons } from '../../../../main/integrations/installed-icons.js'
import { vetIcon } from '../../../../main/integrations/icon-vetting.js'
import { installed, seeded } from '../../../../main/integrations/tests/support.js'
import { builtAttila } from './packet-support.js'
import { ATTILA_APP_ID, ATTILA_DECLARATION, ATTILA_ICON } from '../../integration/declaration.js'
import { ATTILA_PACKET } from '../index.js'

const ICON_FILE = new URL('../../integration/icon.png', import.meta.url)
const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const decode = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes)

describe('the packet the Attila package is built into', () => {
  it('is the last of the build\'s list, so no install waits on asking a provider, and is named as the package folder is', () => {
    expect(PREINSTALLED_PACKETS.at(-1)).toBe(ATTILA_PACKET)
    expect(ATTILA_PACKET.name).toBe('attila')
    expect(originOf(ATTILA_PACKET)).toBe('https://attila-provider.orivon.eth')
    expect(ATTILA_PACKET.ids).toEqual([ATTILA_DECLARATION.id])
    expect(ATTILA_PACKET.publisher).toEqual({ kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' })
  })

  it('assembles into a site of an entry page, its icon and a manifest of the package name, with the one declaration the list names', async () => {
    const built = await builtAttila(ROOT)
    expect(built.store).toBe('attila')
    expect([...built.files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/icon.png', '/index.html'])
    const manifest = JSON.parse(decode(built.files.get('/.well-known/orivon.json'))) as { id: string, entry: string, assets: string[], capabilities: object, integrations: Integration[], package: { summary: string, picture: string } }
    expect(manifest).toMatchObject({ id: ATTILA_APP_ID, entry: 'index.html', assets: ['icon.png'], capabilities: {} })
    expect(manifest.package).toEqual({ summary: expect.stringMatching(/Web3 Score/) as string, picture: ATTILA_ICON })
    expect(manifest.package.summary.length).toBeLessThanOrEqual(PACKAGE_LIMITS.summaryLength)
    expect(manifest.integrations).toEqual([ATTILA_DECLARATION])
    expect(built.site.ids).toEqual(['attila'])
    expect(built.site.bundleHash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(decode(built.files.get('/index.html')).match(/<p>/g)).toHaveLength(1)
  })

  it('declares the Web3 Score provider it declared as a row of the browser, at the same address, and adds its icon', () => {
    const { icon, ...declared } = ATTILA_DECLARATION
    expect(declared).toEqual({ type: 'web3-score', id: 'attila', name: 'Attila', address: 'https://attila.orivonstack.eth/score' })
    expect(icon).toBe(ATTILA_ICON)
  })

  it('carries the icon file as it is, and an icon that passes vetting', async () => {
    const built = await builtAttila(ROOT)
    const bytes = built.files.get('/icon.png')
    expect(bytes).toBeDefined()
    expect(Buffer.from(bytes ?? []).equals(readFileSync(ICON_FILE))).toBe(true)
    expect((bytes?.byteLength ?? Infinity) <= INTEGRATION_LIMITS.iconBytes).toBe(true)
    expect(vetIcon(bytes ?? new Uint8Array(), INTEGRATION_LIMITS.iconBytes).ok).toBe(true)
  })

  it('is drawn beside its row from the origin the list pairs with the package, and from no other, though it equals the browser\'s own mark', async () => {
    const built = await builtAttila(ROOT)
    const bytes = built.files.get('/icon.png') as Uint8Array
    const bundles = { pinnedHash: async () => 'tree', readFile: async () => bytes, readFetched: async () => bytes }
    const origin = originOf(ATTILA_PACKET)
    const rows = seeded(installed(ATTILA_DECLARATION, 'web3-score', origin), installed({ ...ATTILA_DECLARATION, name: 'Another' }, 'web3-score', 'https://another.example'))
    const names = { of: (each: string) => each === origin ? { origin, name: ATTILA_APP_ID, title: 'Attila' } : undefined, paired: (name: string, each: string) => name === ATTILA_APP_ID && each === origin }
    const kept = await createInstalledIcons(bundles, names).urlsFor(rows)
    expect([...kept.keys()]).toEqual([`${origin}#attila`])
    expect(kept.get(`${origin}#attila`)).toMatch(/^data:image\/png;base64,/)
    expect((await createInstalledIcons(bundles).urlsFor(rows)).size).toBe(0)
  })
})
