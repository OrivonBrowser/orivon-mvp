import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { CapabilityKind, IntegrationType, Pattern } from '../../contracts/index.js'
import { MAX_PATTERNS } from '../../broker/policy/connect-preflight.js'
import { effectiveRisk, SECTIONS } from '../floors.js'
import { reachOf } from '../net-need.js'
import { BACKGROUND_EXECUTION, BROAD_RISK, BROWSER_CALLS_GRANT_ID, BROWSER_CALLS_WORDS, CAMERA_GRANT_ID, browserCallsRow, cameraAccessRow, capabilityRisk, codeGroupRisk, egressTypeRow, hidAccessRow, integrationGrantRow, integrationGrantRisk, isBroadRisk, nameResolutionRow, paymentLinksRow, paymentRoutesRow, protocolSchemesRow } from '../risk-table.js'

/** Every kind: a kind added to the contract without a row here fails to compile. */
const KINDS: Record<CapabilityKind, true> = {
  'tcp.connect': true,
  'tcp.listen.local': true,
  'tcp.listen.network': true,
  'udp.bind.local': true,
  'udp.bind.network': true,
  'udp.send': true,
  'https.connect': true,
  fs: true,
  id: true,
  'web.context': true,
  'web.embed': true,
  'media.camera': true,
  'media.microphone': true,
  'media.screen': true,
  'clipboard.read': true,
  secrets: true,
  'trust.score': true,
  fetch: true,
  'devices.hid': true
}
const ALL_KINDS = Object.keys(KINDS) as CapabilityKind[]
const CONNECT_KINDS: CapabilityKind[] = ['tcp.connect', 'https.connect', 'udp.send']
const hosts = (count: number): Pattern[] => Array.from({ length: count }, (_, index) => `host${String(index)}.example:443`)

describe('capabilityRisk', () => {
  it('answers a whole number from 0 to 10 for every kind, with and without patterns', () => {
    for (const kind of ALL_KINDS) {
      for (const patterns of [[], ['*'], ['*:*'], ['example.com:443'], ['8080']]) {
        const risk = capabilityRisk(kind, patterns)
        expect(Number.isInteger(risk), `${kind} ${JSON.stringify(patterns)}`).toBe(true)
        expect(risk).toBeGreaterThanOrEqual(0)
        expect(risk).toBeLessThanOrEqual(10)
      }
    }
  })

  it('puts the kinds that reach what a person keeps, is or runs at the broad risk whatever they name', () => {
    for (const kind of ['secrets', 'id', 'devices.hid', 'web.context', 'web.embed', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network'] as const) {
      expect(capabilityRisk(kind, []), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['8080']), kind).toBe(BROAD_RISK)
    }
    expect(BROAD_RISK).toBe(8)
  })

  it('keeps media, the clipboard, the trust score, reading addresses and the app\'s own folder below the broad risk', () => {
    for (const kind of ['fs', 'trust.score', 'fetch', 'media.camera', 'media.microphone', 'media.screen', 'clipboard.read'] as const) {
      expect(capabilityRisk(kind, []), kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('rates reading any address at the risk of the web read standard code, whatever the grant names', () => {
    expect(capabilityRisk('fetch', [])).toBe(5)
    expect(capabilityRisk('fetch', ['*'])).toBe(5)
  })

  it('raises a connect grant with the breadth of what it names', () => {
    for (const kind of CONNECT_KINDS) {
      const one = capabilityRisk(kind, ['example.com:443'])
      const portRange = capabilityRisk(kind, ['example.com:1024-2048'])
      const several = capabilityRisk(kind, ['a.example:443', 'b.example:443'])
      const many = capabilityRisk(kind, hosts(32))
      expect(one, kind).toBeLessThan(portRange)
      expect(one, kind).toBeLessThan(several)
      expect(several, kind).toBeLessThanOrEqual(many)
      expect(many, kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('makes a connect grant broad for any public address, for an address that is not public and for a host set too large to weigh', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['*:*']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['*:443']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['example.com:443', '*:80']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['192.168.1.5:22']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['127.0.0.1:8080']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, ['[::1]:8080']), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, hosts(MAX_PATTERNS / 2)), kind).toBe(BROAD_RISK)
      expect(capabilityRisk(kind, hosts(MAX_PATTERNS / 2 - 1)), kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('rates the name `localhost`, in every spelling a grant reads as it, as it rates the loopback literals it reaches', () => {
    const spellings = ['localhost', 'LOCALHOST', 'LocalHost', 'localhost.', '[localhost]']
    for (const kind of CONNECT_KINDS) {
      for (const port of ['*', '8080', '5432', '1024-2048']) {
        const literal = capabilityRisk(kind, [`127.0.0.1:${port}`])
        expect(literal, `${kind} 127.0.0.1:${port}`).toBe(BROAD_RISK)
        for (const spelling of spellings) {
          expect(capabilityRisk(kind, [`${spelling}:${port}`]), `${kind} ${spelling}:${port}`).toBe(literal)
        }
      }
      expect(capabilityRisk(kind, ['example.com:443', 'localhost:5432']), kind).toBe(BROAD_RISK)
      expect(isBroadRisk(capabilityRisk(kind, ['localhost:*'])), kind).toBe(true)
    }
  })

  it('does not rate a name that only contains `localhost`, or a sub-glob of it, as reaching this device', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['mylocalhost:8080']), kind).toBeLessThan(BROAD_RISK)
      expect(capabilityRisk(kind, ['localhost.example:8080']), kind).toBeLessThan(BROAD_RISK)
      expect(capabilityRisk(kind, ['app.localhost:8080']), kind).toBeLessThan(BROAD_RISK)
      expect(capabilityRisk(kind, ['*.localhost:8080']), kind).toBe(0)
    }
  })

  it('does not count a public address literal, or a name that is not an address, as reaching beyond the internet', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['8.8.8.8:53']), kind).toBeLessThan(BROAD_RISK)
      expect(capabilityRisk(kind, ['localhost.example.com:443']), kind).toBeLessThan(BROAD_RISK)
    }
  })

  it('grants nothing for a pattern the grammar cannot read', () => {
    for (const kind of CONNECT_KINDS) {
      expect(capabilityRisk(kind, ['not a pattern']), kind).toBe(0)
      expect(capabilityRisk(kind, []), kind).toBe(0)
    }
  })

  it('counts a host once however many ports it names', () => {
    const ports = Array.from({ length: 200 }, (_, index) => `example.com:${String(1024 + index)}`)
    for (const kind of CONNECT_KINDS) expect(capabilityRisk(kind, ports), kind).toBeLessThan(BROAD_RISK)
  })
})

describe('isBroadRisk', () => {
  it('is true from the broad risk up', () => {
    expect(isBroadRisk(BROAD_RISK - 1)).toBe(false)
    expect(isBroadRisk(BROAD_RISK)).toBe(true)
    expect(isBroadRisk(10)).toBe(true)
  })
})

describe('codeGroupRisk', () => {
  it('is the risk a group is shown and asked at: its floor-raised risk', () => {
    for (const section of SECTIONS) {
      for (const risk of [0, 3, 7, 10]) expect(codeGroupRisk(risk, section)).toBe(effectiveRisk(risk, section))
    }
    expect(codeGroupRisk(0, 'account')).toBe(8)
    expect(isBroadRisk(codeGroupRisk(0, 'account'))).toBe(true)
    expect(codeGroupRisk(0, 'integration-list')).toBe(10)
  })
})

describe('integrationGrantRow', () => {
  const PROVISIONAL: Record<IntegrationType, number> = {
    account: 10,
    crypto: BROAD_RISK,
    'address-list': 5,
    payment: 6,
    'network-node': 5,
    tunnel: 9,
    'name-resolution': 6,
    'data-gathering': 5,
    'web3-score': 6,
    extension: 9,
    library: 1,
    standard: 7,
    catalogue: 2,
    dashboard: 10,
    search: 4,
    'link-scheme': 4,
    'ai-agent': 7,
    protocol: 6
  }

  it('has a row for every integration type, a whole number from 0 to 10 with words a person can read', () => {
    expect(Object.keys(PROVISIONAL).sort()).toEqual([...INTEGRATION_TYPES].sort())
    for (const type of INTEGRATION_TYPES) {
      const row = integrationGrantRow(type)
      expect(Number.isInteger(row.risk), type).toBe(true)
      expect(row.risk, type).toBeGreaterThanOrEqual(0)
      expect(row.risk, type).toBeLessThanOrEqual(10)
      expect(row.words.length, type).toBeGreaterThan(0)
      expect(row.words, type).toMatch(/^[\x20-\x7e]+$/)
      expect(integrationGrantRisk(type), type).toBe(row.risk)
    }
  })

  it('holds the provisional numbers, with the rows the wallet and payment packages refine here and not in a second table', () => {
    for (const type of INTEGRATION_TYPES) expect(integrationGrantRisk(type), type).toBe(PROVISIONAL[type])
    expect(integrationGrantRisk('account')).toBe(10)
    expect(integrationGrantRisk('crypto')).toBe(BROAD_RISK)
    expect(integrationGrantRisk('address-list')).toBe(5)
    expect(integrationGrantRisk('payment')).toBe(6)
  })

  it('settles the AI agent at high and not broad: its grant is the ability to ask, and each thing it does is a code under a grant row of its own', () => {
    const risk = integrationGrantRisk('ai-agent')

    // The scale shows 7 to 9 as high, which takes a second press at install; broad starts at 8 and is for what reaches what a person keeps.
    expect(risk).toBeGreaterThanOrEqual(7)
    expect(isBroadRisk(risk)).toBe(false)
    expect(risk).toBeGreaterThan(integrationGrantRisk('payment'))
    expect(risk).toBeLessThan(integrationGrantRisk('crypto'))
    expect(integrationGrantRow('ai-agent').words).toBe('Acts for you through the standards you let it use')
  })

  it('names the routes a payment integration offers, at the payment type\'s risk, and shortens a long list', () => {
    expect(paymentRoutesRow(['swap ETH to USDC'])).toEqual({ risk: 6, words: 'Offers payment routes: swap ETH to USDC' })
    expect(paymentRoutesRow(['swap ETH to USDC', 'bridge DAI to USDC']).words).toBe('Offers payment routes: swap ETH to USDC, bridge DAI to USDC')
    expect(paymentRoutesRow(['a', 'b', 'c', 'd', 'e', 'f']).words).toBe('Offers payment routes: a, b, c, d and 2 more')
    expect(paymentRoutesRow([])).toEqual(integrationGrantRow('payment'))
    expect(isBroadRisk(paymentRoutesRow(['swap ETH to USDC']).risk)).toBe(false)
  })

  it('says after the schemes how far the protocol reaches: any public server with no list, the servers named below with one, none with an empty one', () => {
    const serves = 'Serves the pages of web3:// addresses in your browser, with no check by Orivon of what it sends'
    expect(protocolSchemesRow(['web3'], reachOf(undefined)).words).toBe(`${serves}, and connects to any public server on the internet`)
    expect(protocolSchemesRow(['web3'], reachOf([{ server: 'rpc.example.org:443' }])).words).toBe(`${serves}, and connects only to the servers named below`)
    expect(protocolSchemesRow(['web3'], reachOf([])).words).toBe(`${serves}, and connects to no server`)
    expect(new Set(['any', 'named', 'none'].map((reach) => protocolSchemesRow(['web3'], reach as 'any').risk))).toEqual(new Set([6]))
  })

  it('names the schemes whose links a payment link reader sees, at the payment integration\'s risk', () => {
    expect(paymentLinksRow(['bitcoin'])).toEqual({ risk: integrationGrantRow('payment').risk, words: 'Reads bitcoin: links on any page and asks you to pay what they say' })
    expect(paymentLinksRow(['bitcoin', 'lightning', 'ethereum']).words).toBe('Reads bitcoin:, lightning: and ethereum: links on any page and asks you to pay what they say')
    expect(paymentLinksRow([]).words).toBe('Reads links on any page and asks you to pay what they say')
  })

  it('says how far a network node, a tunnel or data gathering reaches: its own words with no list, where it may go with one, and none with an empty one, at the type\'s risk each time', () => {
    for (const type of ['network-node', 'tunnel', 'data-gathering'] as const) {
      const own = integrationGrantRow(type)
      expect(egressTypeRow(type, reachOf(undefined))).toEqual(own)
      expect(egressTypeRow(type, reachOf([{ server: 'rpc.example.org:443' }]))).toEqual({ risk: own.risk, words: `${own.words}, only to the servers named below` })
      expect(egressTypeRow(type, reachOf([]))).toEqual({ risk: own.risk, words: 'Reaches no server; answers through the codes it uses' })
    }
  })

  it('names every scheme a protocol integration serves, at the protocol type\'s risk, and never counts them', () => {
    expect(protocolSchemesRow(['web3'])).toEqual({ risk: 6, words: 'Serves the pages of web3:// addresses in your browser, with no check by Orivon of what it sends, and connects to any public server on the internet' })
    expect(protocolSchemesRow(['web3', 'fixproto']).words).toBe('Serves the pages of web3:// and fixproto:// addresses in your browser, with no check by Orivon of what it sends, and connects to any public server on the internet')
    expect(protocolSchemesRow(['a', 'b', 'c', 'd', 'e', 'f']).words).toBe('Serves the pages of a://, b://, c://, d://, e:// and f:// addresses in your browser, with no check by Orivon of what it sends, and connects to any public server on the internet')
    const nine = ['fixproto', 'docs', 'wiki', 'media', 'otpauth', 'tg', 'zoommtg', 'steam', 'crx']
    for (const scheme of nine) expect(protocolSchemesRow(nine).words, scheme).toContain(`${scheme}://`)
    expect(protocolSchemesRow([])).toEqual({ risk: 6, words: `${integrationGrantRow('protocol').words}, and connects to any public server on the internet` })
    expect(isBroadRisk(protocolSchemesRow(['web3']).risk)).toBe(false)
    expect(integrationGrantRisk('protocol')).toBeGreaterThan(integrationGrantRisk('data-gathering'))
  })

  it('calls an integration that holds keys, carries traffic, replaces a page or acts on every site broad, and no other', () => {
    const broad = INTEGRATION_TYPES.filter((type) => isBroadRisk(integrationGrantRisk(type)))
    expect(broad.sort()).toEqual(['account', 'crypto', 'dashboard', 'extension', 'tunnel'])
  })

  it('reads an extension by its reach: every site is broad, a list of sites is not, and an unstated reach is every site', () => {
    expect(integrationGrantRisk('extension', 'all-sites')).toBe(9)
    expect(integrationGrantRisk('extension', 'listed-sites')).toBe(5)
    expect(integrationGrantRisk('extension')).toBe(9)
    expect(integrationGrantRow('extension', 'listed-sites').words).not.toBe(integrationGrantRow('extension', 'all-sites').words)
    expect(isBroadRisk(integrationGrantRisk('extension', 'listed-sites'))).toBe(false)
  })

  it('gives no other type a second value for a reach', () => {
    for (const type of INTEGRATION_TYPES) {
      if (type === 'extension') continue
      expect(integrationGrantRow(type, 'listed-sites'), type).toEqual(integrationGrantRow(type, 'all-sites'))
    }
  })

  it('gives the library, which holds no state and no grants, the lowest row', () => {
    const lowest = Math.min(...INTEGRATION_TYPES.map((type) => integrationGrantRisk(type)))
    expect(integrationGrantRisk('library')).toBe(lowest)
  })

  it('says in words that a network node connects on its own, and that running in the background is a grant of its own', () => {
    expect(integrationGrantRow('network-node').words).toBe('Connects to the network on its own')
    expect(BACKGROUND_EXECUTION).toEqual({ risk: 6, words: 'Runs while the browser runs' })
  })
})

describe('nameResolutionRow', () => {
  it('is the row of the type for a resolver that answers names the way NAMES_0_1 does, and for one that lists no codes', () => {
    expect(nameResolutionRow(undefined)).toEqual(integrationGrantRow('name-resolution'))
    expect(nameResolutionRow(['NAMES_0_1'])).toEqual(integrationGrantRow('name-resolution'))
  })

  it('says in its words that a resolver that answers addresses can send a name to a server it chooses, at the risk of the type or above', () => {
    for (const codes of [['NAMES_0_3'], ['NAMES_0_1', 'NAMES_0_3']]) {
      const row = nameResolutionRow(codes)
      expect(row.words, codes.join()).toBe('Looks up the records of names, and can send a name to a server it chooses')
      expect(row.words).toMatch(/^[\x20-\x7e]+$/)
      expect(row.risk).toBeGreaterThanOrEqual(integrationGrantRisk('name-resolution'))
    }
  })
})

describe('nameResolutionRow of a resolver that says which account a name is paid to', () => {
  const lookup = integrationGrantRow('name-resolution').words
  const addresses = `${lookup}, and can send a name to a server it chooses`

  it('adds that it says which account a name is paid to to the words of the type, at the risk of the type', () => {
    for (const codes of [['NAMES_0_1', 'NAMES_PAY_0_1'], ['NAMES_PAY_0_1', 'NAMES_0_2'], ['NAMES_PAY_0_1']]) {
      const row = nameResolutionRow(codes)
      expect(row.words, codes.join()).toBe('Looks up the records of names, and says which account a name is paid to')
      expect(row.risk, codes.join()).toBe(integrationGrantRisk('name-resolution'))
    }
  })

  it('says both when a resolver answers addresses and payments, in one sentence of three parts', () => {
    for (const codes of [['NAMES_0_3', 'NAMES_PAY_0_1'], ['NAMES_PAY_0_1', 'NAMES_0_1', 'NAMES_0_3']]) {
      const row = nameResolutionRow(codes)
      expect(row.words, codes.join()).toBe('Looks up the records of names, can send a name to a server it chooses, and says which account a name is paid to')
      expect(row.risk, codes.join()).toBe(integrationGrantRisk('name-resolution'))
    }
  })

  it('adds that it says which account controls a name, after the payment words when it lists both, at the risk of the type', () => {
    const row = nameResolutionRow(['NAMES_0_1', 'NAMES_OWNER_0_1'])
    expect(row.words).toBe('Looks up the records of names, and says which account controls a name')
    expect(row.risk).toBe(integrationGrantRisk('name-resolution'))
    expect(nameResolutionRow(['NAMES_0_1', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1']).words).toBe('Looks up the records of names, says which account a name is paid to, and says which account controls a name')
    expect(nameResolutionRow(['NAMES_0_3', 'NAMES_OWNER_0_1', 'NAMES_PAY_0_1']).words).toBe('Looks up the records of names, can send a name to a server it chooses, says which account a name is paid to, and says which account controls a name')
    expect(nameResolutionRow(['NAMES_0_1', 'NAMES_OWNER_0_1']).words).toMatch(/^[\x20-\x7e]+$/)
  })

  it('leaves the words of a resolver that lists no payment code as they were', () => {
    expect(nameResolutionRow(['NAMES_0_3']).words).toBe(addresses)
    expect(nameResolutionRow(['NAMES_0_1', 'NAMES_0_2']).words).toBe(lookup)
    expect(nameResolutionRow(undefined).words).toBe(lookup)
  })

  it('writes plain ASCII, as every row of the prompt does', () => {
    expect(nameResolutionRow(['NAMES_0_1', 'NAMES_PAY_0_1']).words).toMatch(/^[\x20-\x7e]+$/)
    expect(nameResolutionRow(['NAMES_0_3', 'NAMES_PAY_0_1']).words).toMatch(/^[\x20-\x7e]+$/)
  })
})

describe('hidAccessRow', () => {
  it('is a broad grant whatever the filters say, and names the vendors a person can look up', () => {
    expect(hidAccessRow([{ vendorId: 0x2c97 }])).toEqual({ risk: BROAD_RISK, words: 'Use USB devices that match: Ledger (vendor 2c97)' })
    expect(hidAccessRow([{ vendorId: 0x2c97, productId: 0x4011 }, { vendorId: 0x2c97 }]).words).toBe('Use USB devices that match: Ledger (vendor 2c97)')
    expect(hidAccessRow([{ vendorId: 0x1209 }, { vendorId: 0x2c97 }]).words).toBe('Use USB devices that match: vendor 1209, Ledger (vendor 2c97)')
  })

  it('says how many more vendors there are than it names, and does not name an empty list', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ vendorId: 0x1200 + index }))
    expect(hidAccessRow(many).words).toMatch(/ and \d+ more$/)
    expect(hidAccessRow([]).words).toBe('Use USB devices')
  })
})

describe('cameraAccessRow', () => {
  it('has the risk an app\'s camera row has, and words that say where the camera may be used', () => {
    expect(CAMERA_GRANT_ID).toBe('camera')
    expect(cameraAccessRow()).toEqual({ risk: capabilityRisk('media.camera', []), words: 'Use the camera in its panel' })
    expect(isBroadRisk(cameraAccessRow().risk)).toBe(false)
  })

  it('writes plain ASCII, as every row of the prompt does', () => {
    expect(cameraAccessRow().words).toMatch(/^[\x20-\x7e]+$/)
  })
})

describe('browserCallsRow', () => {
  it('is the risk of a payment integration, raised to the highest group of the codes it covers', () => {
    expect(BROWSER_CALLS_GRANT_ID).toBe('browser-calls')
    expect(browserCallsRow([])).toEqual({ risk: integrationGrantRisk('payment'), words: BROWSER_CALLS_WORDS })
    expect(browserCallsRow([2, 4, 2]).risk).toBe(integrationGrantRisk('payment'))
    expect(browserCallsRow([2, 9, 4]).risk).toBe(9)
  })

  it('says whose calls the node answers, in plain ASCII as every row of the prompt does', () => {
    expect(BROWSER_CALLS_WORDS).toBe('Answers your browser\'s own payments')
    expect(BROWSER_CALLS_WORDS).toMatch(/^[\x20-\x7e]+$/)
  })
})
