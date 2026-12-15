import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadRowFactsOf } from './load-facts.js'
import { GATEWAYS, GATEWAYS_ROW, IPFS_DECLARATION, IPFS_RECORD, LINK_GATEWAYS, NAME_SERVICES, NODE_ENDPOINT, NODE_ROW } from '../declaration.js'
import { checkRoutedConnect } from '../../../../broker/policy/connect-routed.js'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import type { Pattern } from '../../../../contracts/index.js'
import { NODE_API_PORT } from '../../node/declaration.js'
import { KEPT_SCHEME } from '../kept-address.js'
import { storedSequences } from '../sequences.js'

describe('the IPFS reader\'s declaration', () => {
  it('serves ipfs, ipns and the address of a kept copy, brings the two rows of one record type, and reads other integrations\' servers of that type', () => {
    expect(IPFS_DECLARATION).toMatchObject({ type: 'protocol', hosting: 'page', schemes: ['ipfs', 'ipns', 'ipfskept'], followsNames: true, readsEndpoints: [IPFS_RECORD] })
    expect(loadRowFactsOf(IPFS_DECLARATION)).toEqual([
      { id: NODE_ROW, record: IPFS_RECORD, place: 'early', mode: 'on' },
      { id: GATEWAYS_ROW, record: IPFS_RECORD, place: 'late', mode: 'ask' }
    ])
  })

  it('reaches the node on its loopback port and each gateway and name service by a pattern, and nothing else', () => {
    const net = IPFS_DECLARATION.capabilities?.net
    expect(net?.tcp).toEqual({ connect: [`localhost:${String(NODE_API_PORT)}`] })
    expect(net?.https?.connect).toEqual([...GATEWAYS, ...NAME_SERVICES].map((origin) => `${new URL(origin).hostname}:443`))
    expect(Object.keys(IPFS_DECLARATION.capabilities ?? {})).toEqual(['net'])
    expect(IPFS_DECLARATION.capabilities?.net?.tcp?.listen).toBeUndefined()
    expect(IPFS_DECLARATION.uses).toBeUndefined()
  })

  it('lets the reader\'s fetch reach the node on its loopback port under the declared pattern, and no other port or host', async () => {
    const patterns = (IPFS_DECLARATION.capabilities?.net?.tcp?.connect ?? []) as Pattern[]
    const endpoint = new URL(NODE_ENDPOINT)
    expect(endpoint.hostname).toBe('localhost')
    expect(await checkRoutedConnect(patterns, endpoint.hostname, Number(endpoint.port))).toMatchObject({ allowed: true })
    expect(await checkRoutedConnect(patterns, 'localhost', Number(endpoint.port) + 1)).toMatchObject({ allowed: false })
    expect(await checkRoutedConnect(patterns, 'example.org', Number(endpoint.port))).toMatchObject({ allowed: false })
  })

  it('opens no DNS lookup: the reader\'s sources name no resolver and its page never asks one', () => {
    const files = ['row.ts', 'host.ts'].map((name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')).join('\n')
    expect(files).not.toMatch(/dnslinkValues|resolveDnslink|dohTxtResolver|cloudflare-dns|dns\.google/)
  })
})

describe('the link hosts the IPFS reader declares', () => {
  it('lists one host for each scheme it serves, written as `<scheme>:` and with the subdomain the content address or key becomes', () => {
    expect(IPFS_DECLARATION.gateways).toEqual([{ host: 'ipfs.dweb.link', namespace: 'ipfs:' }, { host: 'ipns.dweb.link', namespace: 'ipns:' }])
    expect(IPFS_DECLARATION.gateways).toBe(LINK_GATEWAYS)
    // The address of a kept copy opens only in this browser: no web host serves it.
    expect(IPFS_DECLARATION.gateways?.map((gateway) => gateway.namespace)).toEqual(IPFS_DECLARATION.schemes.filter((scheme) => scheme !== KEPT_SCHEME).map((scheme) => `${scheme}:`))
  })

  it('is read back by the manifest reader as declared, so a browser that reads the member keeps both', () => {
    const manifest = JSON.stringify({ orivonApiVersion: 0, id: 'orivon.ipfs', name: 'IPFS', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations: [IPFS_DECLARATION] })
    const parsed = parseManifest(manifest)
    if (!parsed.ok) throw new Error(parsed.reason)
    expect(parsed.ignoredIntegrations).toEqual([])
    expect(parsed.manifest.integrations?.[0]).toMatchObject({ type: 'protocol', gateways: LINK_GATEWAYS })
  })

  it('adds nothing to what the reader may reach: no pattern of its net names a link host, and none of its schemes\' subdomains is reachable', async () => {
    const patterns = (IPFS_DECLARATION.capabilities?.net?.https?.connect ?? []) as Pattern[]
    for (const { host } of LINK_GATEWAYS) {
      expect(patterns.map(String).join(' ')).not.toContain(host)
      expect(await checkRoutedConnect(patterns, host, 443)).toMatchObject({ allowed: false })
      expect(await checkRoutedConnect(patterns, `bafyexample.${host}`, 443)).toMatchObject({ allowed: false })
    }
    expect(JSON.stringify(IPFS_DECLARATION.capabilities)).not.toContain('dweb.link')
  })
})

describe('the IPNS sequences kept in the page\'s storage', () => {
  const storage = (initial?: string): Pick<Storage, 'getItem' | 'setItem'> & { value: string | null } => {
    const held = { value: initial ?? null, getItem: () => held.value, setItem: (_key: string, value: string) => { held.value = value } }
    return held
  }

  it('moves forward only, and a restart finds the newest sequence again', () => {
    const held = storage()
    const store = storedSequences(held)
    expect(store.highest('k')).toBeUndefined()
    store.record('k', 7n)
    store.record('k', 3n)
    expect(store.highest('k')).toBe(7n)
    expect(storedSequences(held).highest('k')).toBe(7n)
  })

  it('ignores a stored value that is not a sequence and keeps the run going when the storage refuses a write', () => {
    expect(storedSequences(storage('{"k":"x","j":"4"}')).highest('k')).toBeUndefined()
    expect(storedSequences(storage('not json')).highest('k')).toBeUndefined()
    const refusing = storedSequences({ getItem: () => null, setItem: () => { throw new Error('full') } })
    refusing.record('k', 2n)
    expect(refusing.highest('k')).toBe(2n)
  })
})

describe('the servers the IPFS reader may reach over https', () => {
  const patterns = (IPFS_DECLARATION.capabilities?.net?.https?.connect ?? []) as Pattern[]

  it('reaches each gateway and name service on 443, and the gateways and name services are all the declaration says of the web', async () => {
    for (const origin of [...GATEWAYS, ...NAME_SERVICES]) expect(await checkRoutedConnect(patterns, new URL(origin).hostname, 443)).toMatchObject({ allowed: true })
    expect(patterns).toHaveLength(GATEWAYS.length + NAME_SERVICES.length)
  })

  it('refuses a fetch to any other origin: another host, the same host on another port, and a subdomain of a gateway', async () => {
    const gateway = new URL(GATEWAYS[0] as string).hostname
    expect(await checkRoutedConnect(patterns, 'example.org', 443)).toMatchObject({ allowed: false })
    expect(await checkRoutedConnect(patterns, gateway, 8443)).toMatchObject({ allowed: false })
    expect(await checkRoutedConnect(patterns, `evil.${gateway}`, 443)).toMatchObject({ allowed: false })
    expect(await checkRoutedConnect(patterns, 'delegated-ipfs.dev', 443)).toMatchObject({ allowed: false })
  })
})
