import { describe, expect, it, vi } from 'vitest'
import { IPFS_DECLARATION, LOOKUP_SERVICE_HOSTS } from '../../integration/declaration.js'
import { DELEGATED_ROUTERS } from '../../node/config.js'
import type { OrivonInternal } from '../../../../renderer/pages/shared/bridge.js'
import { NodeSettingsPart } from '../node-settings-part.js'
import { ipfsGui } from '../index.js'
import { nodeSettings } from '../node-settings-section.js'

const LINKABLE = 'Every site published from this browser is announced under one node identity, so they can be linked to each other.'
const row = (id: string): (typeof nodeSettings.rows)[number] => {
  const found = nodeSettings.rows.find((each) => each.id === id)
  if (found === undefined) throw new Error(`no row ${id}`)
  return found
}
const VIEW = { lookupService: true, publishRelay: '', keepAnnounced: true }

describe('the node\'s settings on the IPFS package\'s page', () => {
  it('lists the lookup switch, the relay and the announcing switch in that order, before the pinning service, and draws each itself', () => {
    expect(nodeSettings.rows.map((each) => each.id)).toEqual(['node-lookup', 'node-relay', 'node-keep-announced'])
    expect(ipfsGui.sections.map((each) => each.id)).toEqual(['node-settings', 'pinning'])
    for (const each of nodeSettings.rows) expect(each.control.type).toBe('custom')
    expect(ipfsGui.parts.map((each) => each.name)).toEqual(['nodeSettings', 'pinning'])
  })

  it('shows them whatever the load order says: the page is the package\'s own, and the settings are what the node does when it runs', () => {
    for (const each of nodeSettings.rows) expect(each.visible).toBeUndefined()
  })

  it('says in a sentence what the lookup service learns', () => {
    expect(row('node-lookup').label).toBe('Use a lookup service to find IPFS sites faster')
    expect(row('node-lookup').help).toMatch(/learn which sites you look up/)
  })

  it('says a relay is optional, that visitors reach the site at this computer\'s own address by default, and what a relay can see', () => {
    const help = row('node-relay').help ?? ''
    expect(help).toMatch(/A relay is optional/)
    expect(help).toMatch(/Visitors reach a site published here at this computer's own address/)
    expect(help).toMatch(/the relay sees this computer's address and every visitor's traffic/)
    expect(help).not.toMatch(/nothing is announced/)
  })

  it('says every site published from this browser can be linked, in the row that publishes', () => {
    expect(row('node-keep-announced').help ?? '').toContain(LINKABLE)
  })

  it('says what keeping sites announced does, what it costs, what turning it off does and when a site is reachable', () => {
    const help = row('node-keep-announced').help ?? ''
    expect(row('node-keep-announced').label).toBe('Keep published sites announced')
    for (const words of [/keeps its IPFS node running while Orivon runs/, /announces and renews/, /about 180 MiB received a day for one published site/, /hourly refresh of the node's list of peers/, /a few MiB/, /Off, nothing is announced or renewed/, /unreachable and their names lapse within about two days/, /Nothing is deleted, and turning it on again resumes/, /reachable only while Orivon is running/, /no secret store on this computer, a name lasts only until Orivon quits/, /A change applies at once/]) expect(help).toMatch(words)
  })
})

describe('the words under the node\'s rows on the Loading page', () => {
  const note = (id: string): string => IPFS_DECLARATION.loadRows?.find((each) => each.id === id)?.note ?? ''

  it('never tells the person that nobody else learns which sites the node opens, and names who does: the peers and the lookup services', () => {
    expect(note('node')).toMatch(/^verified/)
    expect(note('node')).not.toMatch(/nobody/i)
    expect(note('node')).toMatch(/IPFS peers/)
    expect(note('node')).toMatch(/lookup services/)
  })

  it('names the lookup services the node asks, the same two its arguments carry', () => {
    expect(LOOKUP_SERVICE_HOSTS).toEqual(DELEGATED_ROUTERS.map((address) => new URL(address).hostname))
    for (const host of LOOKUP_SERVICE_HOSTS) expect(note('node')).toContain(host)
  })

  it('says under the gateways row that the gateways see which sites are opened', () => {
    expect(note('gateways')).toMatch(/gateways see which sites you open/)
  })
})

describe('what the page\'s part asks main and keeps', () => {
  const request = (answer: unknown) => vi.fn(async () => answer)
  const part = (answer: unknown): { part: NodeSettingsPart, request: ReturnType<typeof request>, notified: () => number } => {
    const asked = request(answer)
    let notified = 0
    return { part: new NodeSettingsPart({ request: asked } as unknown as OrivonInternal, () => { notified += 1 }), request: asked, notified: () => notified }
  }

  it('asks main for the view and keeps it', async () => {
    const p = part({ ok: true, view: VIEW })
    expect(p.part.view).toBeNull()
    await p.part.load()
    expect(p.part.view).toEqual(VIEW)
    expect(p.request).toHaveBeenCalledWith('nodeSettings', { type: 'view' })
  })

  it('sends the setting and the value, and takes the view main answers with', async () => {
    const p = part({ ok: true, view: { ...VIEW, keepAnnounced: false } })
    await p.part.set('announce', false)
    expect(p.request).toHaveBeenCalledWith('nodeSettings', { type: 'set', setting: 'announce', value: false })
    expect(p.part.view?.keepAnnounced).toBe(false)
    expect(p.part.problem).toBeUndefined()
  })

  it('shows what main refused, and keeps the view it had', async () => {
    const p = part({ ok: false, reason: 'that is not a value this setting takes' })
    await p.part.set('relay', 'nope')
    expect(p.part.problem).toEqual({ setting: 'relay', reason: 'that is not a value this setting takes' })
    expect(p.part.view).toBeNull()
  })

  it('takes the change main pushes, and no other topic', () => {
    const p = part(undefined)
    expect(p.part.handle('pinning.changed', VIEW)).toBe(false)
    expect(p.part.handle('nodeSettings.changed', VIEW)).toBe(true)
    expect(p.part.view).toEqual(VIEW)
    expect(p.notified()).toBe(1)
  })
})
