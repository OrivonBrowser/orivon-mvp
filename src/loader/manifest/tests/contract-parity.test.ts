import { describe, expect, it } from 'vitest'
import { parseManifest } from '../manifest.js'
import type {
  BareCapability,
  BareWorkerCapability,
  Capabilities,
  DevicesCapability,
  EmbedCapability,
  HidDeviceFilter,
  IntegrationWidget,
  FsCapability,
  HttpsCapability,
  IdCapability,
  Manifest,
  MediaCapability,
  NetCapability,
  PackageInfo,
  TcpCapability,
  UdpCapability,
  TrustCapability,
  WebCapability
} from '../../../contracts/index.js'

// docs/open-questions.md A164: a manifest field the contract allows and the
// loader's own hand-maintained allowlist silently refuses. A field-by-field
// regression test (manifest/tests/consent-granularity.test.ts, the A164 suite in
// manifest/tests/capabilities.test.ts) only proves the field known when it was
// written stays accepted -- it says nothing about the NEXT one. This file
// instead types ONE manifest to require every field every relevant contract
// interface has, at every level, via `Required<T>`: adding a field to any
// of them without updating KITCHEN_SINK below is a TYPE ERROR under
// `npm run typecheck`, not a silent gap. That manifest is then run through
// the real parser -- the same one fetch/bundle.ts and serve.ts call -- so a
// rejection here is the actual failure mode, not a description of it.
// scripts/guards/manifest-parity.mjs is the complementary, always-on CI
// guard; this file is the belt to that check's suspenders (or the reverse).

type Full<T> = Required<T>

type FullManifest = Omit<Full<Manifest>, 'capabilities' | 'widgets' | 'package'> & {
  readonly widgets: ReadonlyArray<Full<IntegrationWidget>>
  readonly package: Full<PackageInfo>
  // The per-type members of an integration are covered by manifest/tests/integrations.test.ts, one
  // sample of each type. 'clipboard' (ADR-0032) has no app door and 'secrets' (ADR-0033) has no
  // fields, so a kitchen-sink manifest naming them would fail the round-trip
  // or prove nothing.
  readonly capabilities: Omit<Full<Capabilities>, 'net' | 'fs' | 'id' | 'web' | 'media' | 'clipboard' | 'secrets' | 'trust' | 'devices' | 'native' | 'bare'> & {
    readonly bare: Omit<Full<BareCapability>, 'worker'> & { readonly worker: Full<BareWorkerCapability> }
    readonly devices: Omit<Full<DevicesCapability>, 'hid'> & { readonly hid: ReadonlyArray<Full<HidDeviceFilter>> }
    readonly media: Full<MediaCapability>
    readonly trust: Full<TrustCapability>
    readonly net: Omit<Full<NetCapability>, 'tcp' | 'udp' | 'https'> & {
      // `router` is an integration's alone: it is declared in the network-node declaration below, and a site's manifest that names it is refused (integration-capabilities.test.ts).
      readonly tcp: Omit<Full<TcpCapability>, 'router'>
      readonly udp: Full<UdpCapability>
      readonly https: Full<HttpsCapability>
    }
    readonly fs: Full<FsCapability>
    readonly id: Full<IdCapability>
    readonly web: Omit<Full<WebCapability>, 'embed'> & { readonly embed: Full<EmbedCapability> }
  }
}

/**
 * Every field every relevant contract interface currently declares, filled
 * with a value the real parser accepts -- chosen to match this codebase's
 * own conventions elsewhere (`"*:*"`, a >=1024 port range, `secp256k1`),
 * never a value invented just to satisfy the type.
 */
const KITCHEN_SINK: FullManifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.kitchen-sink',
  name: 'Kitchen Sink Test App',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['style.css', 'script.js'],
  consentGranularity: 'per-capability',
  crossOriginIsolated: true,
  domain: 'kitchen-sink.example.com',
  otherDomains: ['kitchen-sink.example.org', 'kitchen-sink.example.net'],
  integrations: [{ type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html', hosting: 'page', onTheFly: true, background: true, panel: 'panel.html', uses: [{ code: 'BTC_0_1', optional: true, why: 'Show a balance.' }] }, { type: 'network-node', id: 'node', name: 'Node', hosting: 'page', entry: 'node.html', codes: ['BTC_NET_0_1'], capabilities: { net: { tcp: { router: ['49152-65151'] } } } }],
  package: { summary: 'Every field', description: 'Every member of the block.\nTwo lines.', picture: 'banner.png', gui: 'gui.html', guiHost: 'node', homepage: 'https://kitchen-sink.example/' },
  standards: ['BTC_NET_0_1'],
  widgets: [{ id: 'price', name: 'Price', entry: 'widgets/price.html', minWidth: 200, minHeight: 100 }],
  support: { issues: 'https://github.com/example/kitchen-sink/issues/new?template=problem.yml&app=Kitchen%20Sink' },
  capabilities: {
    protocols: ['magnet'],
    resources: { openFiles: 200_000, programs: 100, threads: 1000, sharedMemoryBytes: 1_073_741_824 },
    net: {
      concurrentSockets: 64,
      tcp: { connect: ['*:*'], askConnect: true, listen: { network: ['1024-65535'] } },
      udp: { bind: { network: ['1024-65535'] }, send: ['*:*'], sendLan: ['*'], discovery: true },
      https: { connect: ['*:*'] }
    },
    fs: { quotaBytes: 104857600 },
    id: { curves: ['secp256k1'] },
    web: { contexts: ['https://kitchen-sink.example'], embed: { origins: ['*'] } },
    media: { camera: true, microphone: true, screen: true },
    trust: { score: true },
    fetch: {},
    integrations: { list: true },
    install: { id: true },
    devices: { hid: [{ vendorId: 0x2c97, productId: 0x4011, usagePage: 0xffa0, usage: 1 }] },
    bare: { worker: { pack: 'workers/', entries: ['main.js'] } }
  }
}

describe('a manifest declaring every field the contract currently allows (A164, contract/loader parity)', () => {
  it('is accepted by the real parser, with no field rejected or ignored as unrecognised', () => {
    const result = parseManifest(JSON.stringify(KITCHEN_SINK))
    if (!result.ok) throw new Error(`expected every declared field to be accepted, got: ${result.reason}`)
    expect(result.ignoredFields).toEqual([])
  })

  it('round-trips every declared field back unchanged', () => {
    const result = parseManifest(JSON.stringify(KITCHEN_SINK))
    if (!result.ok) throw new Error(result.reason)
    expect(result.manifest).toEqual(KITCHEN_SINK)
  })
})
