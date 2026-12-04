import { describe, expect, it, vi } from 'vitest'
import type { RouteService } from '../../route/route-service.js'
import type { Profile } from '../../route/site-partition.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { createSiteEvidence } from '../site-evidence.js'
import { createVerifierRequests } from '../verifier-requests.js'

/** A CID written the one way a read of content by id spells it. */
const READ_CID = `b${'a'.repeat(58)}`

const APP = 'app.example'
const SITE = 'https://shop.example'

/** The verifier requests wired as the subsystem wires them: one answer, from the website's own entry and the tab that shows it, for the partition and the route. */
function wired (entries: Readonly<Record<string, Profile>>, tabs: { choice: (origin: string) => TabTunnelChoice | undefined, ofContents?: (id: number) => TabTunnelChoice | undefined }, listening = true) {
  const gate = new ListeningGate(10_000)
  gate.starting()
  if (listening) gate.listening()
  const request = vi.fn(async () => ({ ok: true }))
  const routes = { hub: { profileFor: (origin: string) => entries[origin] } } as unknown as RouteService
  const evidence = createSiteEvidence({ supervisor: () => undefined, routesOf: () => routes, tabChoiceOf: tabs.choice, ...(tabs.ofContents === undefined ? {} : { tabChoiceOfContents: tabs.ofContents }), choiceOf: () => ({}), summary: () => '' })
  const requests = createVerifierRequests({
    startHost: () => {},
    listeningGate: gate,
    supervisor: () => ({ request }) as unknown as HostSupervisor,
    barredOf: evidence.barredOf,
    choiceOf: () => ({}),
    profileOf: evidence.profileOf,
    throughTunnel: () => false,
    generationOf: () => 0,
    noteKept: () => {}
  })
  return { gate, request, requests }
}

/** Every read and keep made for a page at `origin`, and the partition and route each was sent with. */
async function sentFor (origin: string, entries: Readonly<Record<string, Profile>>, choice: TabTunnelChoice | undefined): Promise<Array<{ kind: string, partition?: string, route?: string }>> {
  const { request, requests } = wired(entries, { choice: (shown) => shown === origin ? choice : undefined })
  await requests.verifierIpfsGet(APP, 'bafy', undefined, 10, 1_000, origin)
  await requests.verifierIpfsGet(APP, READ_CID, undefined, 10, 1_000, origin)
  await requests.verifierIpfsAdd(APP, new Uint8Array([1]), 1_000, origin)
  await requests.verifierIpfsPin(APP, 'bafy', false, 1_000, origin)
  await requests.verifierIpfsPins(APP, 1_000, origin)
  await requests.verifierEthRpc(origin, 'eth_chainId', [], 1_000)
  await requests.verifierNameRecords(origin, 'vitalik.eth', 1_000)
  return (request.mock.calls as unknown as Array<[{ kind: string, partition?: string, route?: string }]>).map(([sent]) => ({ kind: sent.kind, ...(sent.partition !== undefined && { partition: sent.partition }), ...(sent.route !== undefined && { route: sent.route }) }))
}

describe('the reads made for a page in a tab that carries a tunnel choice', () => {
  it('read and keep in the tunnel\'s partition and leave by its route, though the website\'s own entry is off', async () => {
    const sent = await sentFor(SITE, { [SITE]: 'direct' }, 'nym')
    expect(sent).toEqual([
      { kind: 'ipfs-get', partition: `code:nym:${APP}`, route: 'nym' },
      { kind: 'ipfs-get', partition: `code:nym:${APP}`, route: 'nym' },
      { kind: 'ipfs-add', partition: `code:nym:${APP}`, route: 'nym' },
      { kind: 'ipfs-pin', partition: `code:nym:${APP}`, route: 'nym' },
      { kind: 'ipfs-pins', partition: `code:nym:${APP}`, route: 'nym' },
      { kind: 'eth-rpc', route: 'nym' },
      { kind: 'name-records', route: 'nym' }
    ])
  })

  it('do the same for a website with no entry, and for one whose entry is the other tunnel', async () => {
    for (const entries of [{}, { [SITE]: 'socks5' as const }]) {
      for (const sent of await sentFor(SITE, entries, 'nym')) {
        expect(sent.route, sent.kind).toBe('nym')
        if (sent.partition !== undefined) expect(sent.partition, sent.kind).toBe(`code:nym:${APP}`)
      }
    }
    for (const sent of await sentFor(SITE, {}, 'socks5')) {
      expect(sent.route, sent.kind).toBe('socks5')
      if (sent.partition !== undefined) expect(sent.partition, sent.kind).toBe(`code:socks5:${APP}`)
    }
  })

  it('follow a direct choice only where the website has no tunnel of its own', async () => {
    for (const sent of await sentFor(SITE, { [SITE]: 'nym' }, 'direct')) {
      expect(sent.route, sent.kind).toBe('nym')
      if (sent.partition !== undefined) expect(sent.partition, sent.kind).toBe(`code:nym:${APP}`)
    }
    for (const entries of [{}, { [SITE]: 'direct' as const }]) {
      for (const sent of await sentFor(SITE, entries, 'direct')) {
        expect(sent.route, sent.kind).toBeUndefined()
        if (sent.partition !== undefined) expect(sent.partition, sent.kind).toBe(`code:direct:${APP}`)
      }
    }
  })

  it('leave a page the tab does not show, and a tab with no choice, as the website\'s own entry has them', async () => {
    const own = await sentFor(SITE, { [SITE]: 'nym' }, undefined)
    expect(own.every((sent) => sent.route === 'nym' && (sent.partition === undefined || sent.partition === `code:nym:${APP}`))).toBe(true)
    const plain = await sentFor(SITE, {}, undefined)
    expect(plain.every((sent) => sent.route === undefined && (sent.partition === undefined || sent.partition === `code:${APP}`))).toBe(true)
    const { request, requests } = wired({}, { choice: (origin) => origin === SITE ? 'nym' : undefined })
    await requests.verifierIpfsPins(APP, 1_000, 'https://elsewhere.example')
    await requests.verifierIpfsPins(APP, 1_000)
    expect(request).toHaveBeenNthCalledWith(1, { kind: 'ipfs-pins', partition: `code:${APP}` }, 1_000, undefined)
    expect(request).toHaveBeenNthCalledWith(2, { kind: 'ipfs-pins', partition: `code:${APP}` }, 1_000, undefined)
  })

  it('fail for this computer\'s own pages in a tab with a tunnel choice, which cannot carry them, and are never sent direct', async () => {
    const local = 'http://localhost:3000'
    const { request, requests } = wired({}, { choice: (origin) => origin === local ? 'nym' : undefined })
    await expect(requests.verifierIpfsGet(APP, 'bafy', undefined, 10, 1_000, local)).rejects.toThrow(/unavailable/)
    await expect(requests.verifierIpfsAdd(APP, new Uint8Array([1]), 1_000, local)).rejects.toThrow(/unavailable/)
    await expect(requests.verifierEthRpc(local, 'eth_chainId', [], 1_000)).rejects.toThrow(/unavailable/)
    await expect(requests.verifierNameRecords(local, 'vitalik.eth', 1_000)).rejects.toThrow(/unavailable/)
    expect(request).not.toHaveBeenCalled()
  })

  it('read under this computer\'s own pages\' default partition when no tab has a tunnel choice', async () => {
    for (const sent of await sentFor('http://localhost:3000', {}, undefined)) {
      expect(sent.route, sent.kind).toBeUndefined()
      if (sent.partition !== undefined) expect(sent.partition, sent.kind).toBe(`code:${APP}`)
    }
  })

  it('keep a website whose entry is the installed tunnel on it, under a direct choice', async () => {
    for (const sent of await sentFor(SITE, { [SITE]: 'integration' }, 'direct')) {
      expect(sent.route, sent.kind).toBe('integration')
      if (sent.partition !== undefined) expect(sent.partition, sent.kind).toBe(`code:integration:${APP}`)
    }
  })

  it('keep the partition and the route the tab had when the call started, though its choice goes while the call waits for the host', async () => {
    let choice: TabTunnelChoice | undefined = 'nym'
    const { gate, request, requests } = wired({}, { choice: () => choice }, false)
    const asked = requests.verifierIpfsGet(APP, 'bafy', undefined, 10, 1_000, SITE)
    choice = undefined
    gate.listening()
    await asked
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-get', cid: 'bafy', partition: `code:nym:${APP}`, maxBytes: 10, route: 'nym' }, 1_000, undefined)
  })

  it('follow the tab of the page that asked, never another tab that shows the same website', async () => {
    const tabs = { choice: () => 'socks5' as const, ofContents: (id: number) => id === 7 ? 'socks5' as const : undefined }
    const { request, requests } = wired({}, tabs)
    await requests.verifierIpfsGet(APP, 'bafy', undefined, 10, 1_000, SITE, undefined, 8)
    await requests.verifierEthRpc(SITE, 'eth_chainId', [], 1_000, undefined, undefined, undefined, 8)
    await requests.verifierIpfsGet(APP, 'bafy', undefined, 10, 1_000, SITE, undefined, 7)
    await requests.verifierRecordFetch(APP, 'arw', 'A'.repeat(43), undefined, 10, 1_000, SITE, undefined, 7)
    const sent = (request.mock.calls as unknown as Array<[{ kind: string, partition?: string, route?: string }]>).map(([one]) => one)
    expect(sent[0]).toMatchObject({ kind: 'ipfs-get', partition: `code:${APP}` })
    expect(sent[0]?.route).toBeUndefined()
    expect(sent[1]?.route).toBeUndefined()
    expect(sent[2]).toMatchObject({ partition: `code:socks5:${APP}`, route: 'socks5' })
    expect(sent[3]).toMatchObject({ kind: 'record-fetch', partition: `code:socks5:${APP}`, route: 'socks5' })
  })
})
