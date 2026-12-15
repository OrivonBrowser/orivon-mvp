// The `gateways` member of a name resolver: read back unchanged, and each form this build refuses.

import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'
import { SAMPLES } from './integration-samples.js'

const manifestWith = (integrations: unknown): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, integrations
})

function read (integrations: unknown): { integrations: readonly Integration[] | undefined, ignored: readonly string[] } {
  const result = parseManifest(manifestWith(integrations))
  if (!result.ok) throw new Error(result.reason)
  return { integrations: result.manifest.integrations, ignored: result.ignoredIntegrations }
}

function rejection (integrations: unknown): string {
  const result = parseManifest(manifestWith(integrations))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

const GATEWAY = { host: 'names.example', namespace: '.sol' }
const resolverWith = (gateways: unknown, namespaces: readonly string[] = ['.sol']): Record<string, unknown> => ({ ...SAMPLES['name-resolution'], namespaces, gateways })

describe('manifest.integrations: the gateways a name resolver declares', () => {
  it('reads them back unchanged, in the order they are listed', () => {
    const entry = resolverWith([GATEWAY, { host: 'sol.example.net', namespace: '.sol' }, { host: 'abc.example', namespace: '.abc' }], ['.sol', '.abc'])
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
  })

  it('reads a resolver that declares none exactly as before', () => {
    expect(read([SAMPLES['name-resolution']])).toEqual({ integrations: [SAMPLES['name-resolution']], ignored: [] })
  })

  it('reads four gateways and refuses a fifth', () => {
    const four = ['a', 'b', 'c', 'd'].map((label) => ({ host: `${label}.example`, namespace: '.sol' }))
    expect(read([resolverWith(four)]).integrations).toHaveLength(1)
    expect(rejection([resolverWith([...four, { host: 'e.example', namespace: '.sol' }])])).toContain('integrations[0].gateways has 5 entries')
  })

  it.each([
    ['gateways that are not a list', 'yes', 'integrations[0].gateways must be an array'],
    ['gateways that are null', null, 'integrations[0].gateways must be an array'],
    ['an empty list', [], 'integrations[0].gateways must not be empty when present'],
    ['a gateway that is not an object', ['names.example'], 'integrations[0].gateways[0] must be an object'],
    ['a host that is missing', [{ namespace: '.sol' }], 'integrations[0].gateways[0].host must be'],
    ['a host that is not text', [{ ...GATEWAY, host: 7 }], 'integrations[0].gateways[0].host must be'],
    ['a host of one label', [{ ...GATEWAY, host: 'example' }], 'integrations[0].gateways[0].host must be lower-case ASCII of two labels or more'],
    ['a host in capitals', [{ ...GATEWAY, host: 'Names.Example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a scheme', [{ ...GATEWAY, host: 'https://names.example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a port', [{ ...GATEWAY, host: 'names.example:8443' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a path', [{ ...GATEWAY, host: 'names.example/x' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a leading dot', [{ ...GATEWAY, host: '.names.example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a trailing dot', [{ ...GATEWAY, host: 'names.example.' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with an empty label', [{ ...GATEWAY, host: 'names..example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host that is not ASCII', [{ ...GATEWAY, host: 'nämes.example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host that is an address', [{ ...GATEWAY, host: '10.0.0.1' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host longer than a host can be', [{ ...GATEWAY, host: `${'a'.repeat(60)}.`.repeat(5) + 'example' }], 'integrations[0].gateways[0].host is longer than a host can be'],
    ['a namespace that is missing', [{ host: 'names.example' }], 'integrations[0].gateways[0].namespace must be'],
    ['a namespace for every name', [{ ...GATEWAY, namespace: '*' }], 'integrations[0].gateways[0].namespace must be a dot and a lower-case label such as ".sol", never "*"'],
    ['a namespace with no dot', [{ ...GATEWAY, namespace: 'sol' }], 'integrations[0].gateways[0].namespace must be a dot and a lower-case label'],
    ['a namespace the resolver does not serve', [{ ...GATEWAY, namespace: '.abc' }], 'integrations[0].gateways[0].namespace must be one of the resolver\'s own namespaces'],
    ['a host listed twice', [GATEWAY, { ...GATEWAY }], 'integrations[0].gateways lists names.example twice']
  ])('refuses %s', (_label, gateways, reason) => {
    expect(rejection([resolverWith(gateways)])).toContain(reason)
  })

  it('refuses a gateway for a namespace of a resolver that serves every other name', () => {
    expect(rejection([resolverWith([{ host: 'names.example', namespace: '.sol' }], ['*'])])).toContain('must be one of the resolver\'s own namespaces')
  })

  it('skips the entry, and loads the rest, for a member of a gateway this build lacks', () => {
    const result = read([resolverWith([{ ...GATEWAY, path: '/x' }]), SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored).toEqual([expect.stringMatching(/^integrations\[0\]\.gateways\[0\] has an unrecognised field: "path": skipped$/)])
  })

  it('drops a declaration it refuses from a manifest an earlier build pinned, rather than the manifest', () => {
    const pinned = parseManifest(manifestWith([resolverWith([{ ...GATEWAY, host: 'Names.Example' }]), SAMPLES.dashboard]), { pinned: true })
    if (!pinned.ok) throw new Error(pinned.reason)
    expect(pinned.manifest.integrations).toEqual([SAMPLES.dashboard])
    expect(pinned.ignoredIntegrations).toEqual([expect.stringContaining('integrations[0].gateways[0].host must be lower-case ASCII')])
  })
})

const LINK = { host: 'gateway.example', namespace: 'web3:' }
const protocolWith = (gateways: unknown, schemes: readonly string[] = ['web3']): Record<string, unknown> => ({ ...SAMPLES.protocol, schemes, gateways })

describe('manifest.integrations: the link gateways a protocol integration declares', () => {
  it('reads them back unchanged, in the order they are listed, beside a protocol that declares none read as before', () => {
    const entry = protocolWith([LINK, { host: 'mirror.example', namespace: 'web3:' }, { host: 'other.example', namespace: 'web4:' }], ['web3', 'web4'])
    expect(read([entry])).toEqual({ integrations: [entry], ignored: [] })
    expect(read([SAMPLES.protocol])).toEqual({ integrations: [SAMPLES.protocol], ignored: [] })
  })

  it('reads a namespace that is a scheme and a colon, which a resolver\'s ending would refuse', () => {
    expect(rejection([resolverWith([{ host: 'names.example', namespace: 'web3:' }])])).toContain('integrations[0].gateways[0].namespace must be a dot and a lower-case label')
    expect(read([protocolWith([LINK])]).integrations).toHaveLength(1)
  })

  it('reads four gateways and refuses a fifth', () => {
    const four = ['a', 'b', 'c', 'd'].map((label) => ({ host: `${label}.example`, namespace: 'web3:' }))
    expect(read([protocolWith(four)]).integrations).toHaveLength(1)
    expect(rejection([protocolWith([...four, { host: 'e.example', namespace: 'web3:' }])])).toContain('integrations[0].gateways has 5 entries')
  })

  it.each([
    ['gateways that are not a list', 'yes', 'integrations[0].gateways must be an array'],
    ['an empty list', [], 'integrations[0].gateways must not be empty when present'],
    ['a gateway that is not an object', ['gateway.example'], 'integrations[0].gateways[0] must be an object'],
    ['a host that is missing', [{ namespace: 'web3:' }], 'integrations[0].gateways[0].host must be'],
    ['a host of one label', [{ ...LINK, host: 'example' }], 'integrations[0].gateways[0].host must be lower-case ASCII of two labels or more'],
    ['a host in capitals', [{ ...LINK, host: 'Gateway.Example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a scheme', [{ ...LINK, host: 'https://gateway.example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a port', [{ ...LINK, host: 'gateway.example:8443' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host with a path', [{ ...LINK, host: 'gateway.example/x' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host that is an address', [{ ...LINK, host: '10.0.0.1' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host that is not ASCII', [{ ...LINK, host: 'gätewäy.example' }], 'integrations[0].gateways[0].host must be lower-case ASCII'],
    ['a host longer than a host can be', [{ ...LINK, host: `${'a'.repeat(60)}.`.repeat(5) + 'example' }], 'integrations[0].gateways[0].host is longer than a host can be'],
    ['a namespace that is missing', [{ host: 'gateway.example' }], 'integrations[0].gateways[0].namespace must be'],
    ['a namespace with no colon', [{ ...LINK, namespace: 'web3' }], 'integrations[0].gateways[0].namespace must be a lower-case scheme and a colon'],
    ['a namespace that is a top-level domain', [{ ...LINK, namespace: '.web3' }], 'integrations[0].gateways[0].namespace must be a lower-case scheme and a colon'],
    ['a namespace for every address', [{ ...LINK, namespace: '*' }], 'integrations[0].gateways[0].namespace must be a lower-case scheme and a colon'],
    ['a namespace with a path after the colon', [{ ...LINK, namespace: 'web3://' }], 'integrations[0].gateways[0].namespace must be a lower-case scheme and a colon'],
    ['a namespace in capitals', [{ ...LINK, namespace: 'WEB3:' }], 'integrations[0].gateways[0].namespace must be a lower-case scheme and a colon'],
    ['a namespace that is a scheme the integration does not serve', [{ ...LINK, namespace: 'bzz:' }], 'integrations[0].gateways[0].namespace must be `<scheme>:` of one of the integration\'s own schemes'],
    ['a host listed twice', [LINK, { ...LINK, namespace: 'web3:' }], 'integrations[0].gateways lists gateway.example twice']
  ])('refuses %s', (_label, gateways, reason) => {
    expect(rejection([protocolWith(gateways)])).toContain(reason)
  })

  it('skips the entry, and loads the rest, for a member of a gateway this build lacks', () => {
    const result = read([protocolWith([{ ...LINK, opens: true }]), SAMPLES.dashboard])
    expect(result.integrations).toEqual([SAMPLES.dashboard])
    expect(result.ignored).toEqual([expect.stringMatching(/^integrations\[0\]\.gateways\[0\] has an unrecognised field: "opens": skipped$/)])
  })

  it('adds nothing to what the integration may reach: the declaration reads back with the capabilities it listed', () => {
    const net = { net: { https: { connect: ['node.example:443'] } } }
    const entry = { ...protocolWith([LINK]), capabilities: net }
    expect(read([entry]).integrations).toEqual([entry])
    expect(JSON.stringify(read([protocolWith([LINK])]).integrations)).not.toContain('gateway.example:443')
  })
})
