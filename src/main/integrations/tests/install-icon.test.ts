// What an install does with the icon a declaration names: the question shows it when it is good and is the same without it
// when it is not, the page reads it back from the files pinned for the site, a site that names a file it does not serve is
// refused, and a new version that changes only the icon asks nothing.
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS } from '../../../contracts/index.js'
import type { Integration } from '../../../contracts/index.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import { createInstalledIcons } from '../installed-icons.js'
import type { InstalledIcons } from '../installed-icons.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { pngOf, svgOf, text } from './icon-fixtures.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const urlOf = (png: Uint8Array): string => `data:image/png;base64,${Buffer.from(png).toString('base64')}`
const BLUE = pngOf(32, 32, [30, 120, 220])
const GREEN = pngOf(32, 32, [30, 180, 90])

/** A rig whose runner vets icons as the browser's does, over a site that serves `files` and declares `integrations`. */
function start (integrations: readonly Integration[], files: Record<string, Uint8Array>): { made: Rig, icons: InstalledIcons, install: () => Promise<InstallRunResult> } {
  const made = createRig({ site: { integrations, files } })
  rigs.push(made)
  const icons = createInstalledIcons(made.bundles)
  const runner = createInstallRunner({ ...made.deps, icons })
  return { made, icons, install: async () => await runner.install({ hintedUrl: ORIGIN }) }
}

const row = (made: Rig, id: string) => made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#${id}`)

describe('the icon of an integration being added', () => {
  it('is drawn in the question about it, and again on the page, from the files pinned for the site', async () => {
    const { made, icons, install } = start([searchDeclaration({ icon: 'icon.png' })], { 'icon.png': BLUE })
    expect(await install()).toMatchObject({ outcome: 'installed' })
    expect(made.asked).toHaveLength(1)
    expect(made.asked[0]?.icon).toBe(urlOf(BLUE))
    expect([...(await icons.urlsFor(made.integrations.entries()))]).toEqual([[`${ORIGIN}#search`, urlOf(BLUE)]])
  })

  it('is drawn for the one integration a question is about, and for none of several asked about together', async () => {
    const { made, install } = start([searchDeclaration({ icon: 'icon.png' }), scoreDeclaration({ icon: 'icon.png' })], { 'icon.png': BLUE })
    expect(await install()).toMatchObject({ outcome: 'installed' })
    expect(made.asked[0]).not.toHaveProperty('icon')
  })

  it('is not in the question when the build gives the runner no vetting', async () => {
    const made = createRig({ site: { integrations: [searchDeclaration({ icon: 'icon.png' })], files: { 'icon.png': BLUE } } })
    rigs.push(made)
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.asked[0]).not.toHaveProperty('icon')
  })

  it.each([
    ['an SVG with a script', text(svgOf('<script>alert(1)</script>'))],
    ['an SVG with an event attribute', text(svgOf('', ' onload="alert(1)"'))],
    ['an SVG that loads an address', text(svgOf('<image href="https://a.example/x.png"/>'))],
    ['a file over the size the contract allows', new Uint8Array([...BLUE, ...new Uint8Array(INTEGRATION_LIMITS.iconBytes)])],
    ['a file that is not an image', text('<html>nothing to see</html>')]
  ])('is not drawn when it is %s, and the integration is added all the same', async (_label, bytes) => {
    const { made, icons, install } = start([searchDeclaration({ icon: 'icon.png' })], { 'icon.png': bytes })
    expect(await install()).toMatchObject({ outcome: 'installed' })
    expect(made.asked[0]).not.toHaveProperty('icon')
    expect(row(made, 'search')).toBeDefined()
    expect((await icons.urlsFor(made.integrations.entries())).size).toBe(0)
  })

  it('is not drawn beside the name of a built-in, or when it is a built-in\'s mark', async () => {
    const helios = readFileSync(new URL('../../../renderer/assets/integrations/swarm.png', import.meta.url))
    const named = start([searchDeclaration({ name: 'Helios', icon: 'icon.png' })], { 'icon.png': BLUE })
    expect(await named.install()).toMatchObject({ outcome: 'installed' })
    expect(named.made.asked[0]).not.toHaveProperty('icon')
    expect((await named.icons.urlsFor(named.made.integrations.entries())).size).toBe(0)
    const copied = start([searchDeclaration({ name: 'Faster search', icon: 'icon.png' })], { 'icon.png': helios })
    expect(await copied.install()).toMatchObject({ outcome: 'installed' })
    expect(copied.made.asked[0]).not.toHaveProperty('icon')
    expect((await copied.icons.urlsFor(copied.made.integrations.entries())).size).toBe(0)
  })

  it('refuses a site that names an icon it does not serve, before anything is asked or written', async () => {
    const { made, install } = start([searchDeclaration({ icon: 'missing.png' })], { 'other.png': BLUE })
    const result = await install()
    expect(result).toMatchObject({ outcome: 'refused' })
    expect(made.asked).toHaveLength(0)
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  })

  it('pins the files of a site for an icon alone, so the icon can be read again after a restart', async () => {
    const { made, install } = start([searchDeclaration({ icon: 'icon.png' })], { 'icon.png': BLUE })
    expect(await install()).toMatchObject({ outcome: 'installed', bundleHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) })
    expect(await made.bundles.pinnedHash(ORIGIN)).toMatch(/^sha256:[0-9a-f]{64}$/)
  })
})

describe('a new version that changes the icon', () => {
  async function installedWithIcon (): Promise<{ made: Rig, up: ReturnType<typeof updatesRig>, icons: InstalledIcons }> {
    const made = createRig({ site: { integrations: [searchDeclaration({ icon: 'a.png' })], files: { 'a.png': BLUE } } })
    rigs.push(made)
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    made.asked.length = 0
    return { made, up, icons: createInstalledIcons(made.bundles) }
  }

  it('moves with no question, whether the icon is another file or gone', async () => {
    const { made, up } = await installedWithIcon()
    made.serve({ integrations: [searchDeclaration({ icon: 'b.png' })], files: { 'b.png': GREEN }, version: '2.0.0' })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    made.serve({ integrations: [searchDeclaration()], files: {}, version: '3.0.0' })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(0)
  })

  it('draws the new icon once the site moves, for something else it asks about, and does not put the icon in that question', async () => {
    const { made, up, icons } = await installedWithIcon()
    made.serve({ integrations: [searchDeclaration({ icon: 'b.png', background: true })], files: { 'b.png': GREEN }, version: '2.0.0' })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
    expect(JSON.stringify(made.asked[0])).not.toContain('data:image')
    expect([...(await icons.urlsFor(made.integrations.entries()))]).toEqual([[`${ORIGIN}#search`, urlOf(GREEN)]])
  })
})
