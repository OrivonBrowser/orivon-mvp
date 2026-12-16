import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { Integration } from '../../../contracts/index.js'
import { CHANNEL_WORDS, OFFICIAL_FUNCTION_REACH, REACH_CLASS_BY_TYPE, SITE_CHANNEL_GROUPS, TAB_PAGE_TYPES, answerReachesTab, isOfficialModule, opensConnection } from '../reach-tables.js'

const listed = OFFICIAL_MODULES.flatMap((module) => Object.keys(module.functions).map((name) => `${module.code}.${name}`))

describe('the verdict on every official function', () => {
  it('leaves out no function of a module Orivon ships', () => {
    expect(listed.filter((key) => !Object.hasOwn(OFFICIAL_FUNCTION_REACH, key))).toEqual([])
  })

  it('names no function that is not there', () => {
    expect(Object.keys(OFFICIAL_FUNCTION_REACH).filter((key) => !listed.includes(key))).toEqual([])
  })

  it('calls a function writes exactly when its group is in section write', () => {
    for (const module of OFFICIAL_MODULES) {
      for (const [name, fn] of Object.entries(module.functions)) {
        const writes = module.groups[fn.group]?.section === 'write'
        expect(OFFICIAL_FUNCTION_REACH[`${module.code}.${name}`] === 'writes', `${module.code}.${name}`).toBe(writes)
      }
    }
  })

  it('sends out through the reads whose argument picks the party it reaches, through the model call, which carries a whole conversation to a provider, and through the address of a page', () => {
    const sends = Object.entries(OFFICIAL_FUNCTION_REACH).filter(([, reach]) => reach === 'sends').map(([key]) => key).sort()
    expect(sends).toEqual(['IPFS_0_1.get', 'IPFS_0_1.stat', 'IPFS_0_2.get', 'IPFS_0_2.stat', 'IPFS_0_3.block', 'IPFS_0_3.get', 'IPFS_0_3.nameGet', 'IPFS_0_3.nameRecord', 'IPFS_0_3.providers', 'IPFS_0_3.resolve', 'IPFS_0_3.stat', 'LLM_0_1.respond', 'NAMES_0_1.resolve', 'NAMES_0_2.resolve', 'NAMES_0_3.resolve', 'NAMES_OWNER_0_1.owner', 'NAMES_PAY_0_1.payTo', 'SWARM_0_1.get', 'SWARM_0_2.get', 'SWARM_0_3.feedGet', 'SWARM_0_3.get', 'SWARM_0_4.feedGet', 'SWARM_0_4.get', 'WEB_FETCH_0_1.fetchText'])
  })

  it('has the prompt\'s words for every group that is not free, and for no other', () => {
    const channels = OFFICIAL_MODULES.flatMap((module) => Object.entries(module.functions)
      .filter(([name]) => OFFICIAL_FUNCTION_REACH[`${module.code}.${name}`] !== 'free')
      .map(([, fn]) => `${module.code}.${fn.group}`))
    expect(Object.keys(CHANNEL_WORDS).sort()).toEqual([...new Set(channels)].sort())
    for (const words of Object.values(CHANNEL_WORDS)) expect(words).toMatch(/^Can send /)
  })

  it('says of the account a name is paid to that a name picks the party it reaches, as a lookup does, in the words of the lookups', () => {
    expect(OFFICIAL_FUNCTION_REACH['NAMES_PAY_0_1.payTo']).toBe('sends')
    expect(CHANNEL_WORDS['NAMES_PAY_0_1.pay-to']).toBe('Can send what it sees out through name lookups')
    expect(CHANNEL_WORDS['NAMES_PAY_0_1.pay-to']).toBe(CHANNEL_WORDS['NAMES_0_1.resolve'])
  })

  it('says of the account that controls a name what it says of a lookup: the name picks the party it reaches, in the words of the lookups', () => {
    expect(OFFICIAL_FUNCTION_REACH['NAMES_OWNER_0_1.owner']).toBe('sends')
    expect(CHANNEL_WORDS['NAMES_OWNER_0_1.owner']).toBe(CHANNEL_WORDS['NAMES_0_1.resolve'])
  })

  it('states to a site, beside its group, only a group that has words, and the address of a page is one', () => {
    for (const key of SITE_CHANNEL_GROUPS) expect(Object.keys(CHANNEL_WORDS), key).toContain(key)
    expect([...SITE_CHANNEL_GROUPS]).toEqual(['WEB_FETCH_0_1.read'])
  })
})

describe('the series group of ETH_0_1', () => {
  const series = ['ETH_0_1.sendSeries', 'ETH_0_1.seriesStatus', 'ETH_0_1.seriesCancel']

  it('puts data on a network, so each of its functions writes and a type that holds keys is refused it', () => {
    for (const key of series) expect(OFFICIAL_FUNCTION_REACH[key], key).toBe('writes')
    // A series is signed for a site only through the group above, never by a function of its own: the table lists none.
    expect(Object.keys(OFFICIAL_FUNCTION_REACH).filter((key) => key.startsWith('ETH_0_1.sign') && key !== 'ETH_0_1.signMessage' && key !== 'ETH_0_1.signTypedData' && key !== 'ETH_0_1.signTransaction')).toEqual([])
  })

  it('says to an integration\'s install prompt that it can send data out through Ethereum, and says nothing of it to a site beside its group', () => {
    expect(CHANNEL_WORDS['ETH_0_1.series']).toBe('Can send data out through Ethereum (a series of transactions you confirm)')
    expect(SITE_CHANNEL_GROUPS.has('ETH_0_1.series')).toBe(false)
  })
})

describe('the plan group of ETH_0_1', () => {
  it('puts data on a network, so each of its functions writes and says so to an integration\'s install prompt alone', () => {
    for (const key of ['ETH_0_1.sendPlan', 'ETH_0_1.planStatus', 'ETH_0_1.planCancel']) expect(OFFICIAL_FUNCTION_REACH[key], key).toBe('writes')
    expect(CHANNEL_WORDS['ETH_0_1.plan']).toBe('Can send data out through the wallet (store data in transactions you confirm)')
    expect(SITE_CHANNEL_GROUPS.has('ETH_0_1.plan')).toBe(false)
  })
})

describe('the reach class of a type', () => {
  it('puts the four types that have the network in egress', () => {
    const egress = Object.entries(REACH_CLASS_BY_TYPE).filter(([, kind]) => kind === 'egress').map(([type]) => type).sort()
    expect(egress).toEqual(['data-gathering', 'network-node', 'protocol', 'tunnel'])
  })
})

describe('isOfficialModule', () => {
  it('holds for the modules Orivon ships and for no other code', () => {
    for (const module of OFFICIAL_MODULES) expect(isOfficialModule(module)).toBe(true)
    expect(isOfficialModule({ ...OFFICIAL_MODULES[0], code: 'BTC_NET_0_1@bisq.eth' } as unknown as (typeof OFFICIAL_MODULES)[number])).toBe(false)
  })
})

describe('opensConnection', () => {
  const declared = (type: string, extra: Record<string, unknown> = {}): Integration => ({ type, ...extra } as unknown as Integration)

  it('is false for a logic type, whatever codes it uses: what it reads it reads through the providers of those codes', () => {
    expect(opensConnection({ type: 'name-resolution' })).toBe(false)
    expect(opensConnection({ type: 'name-resolution', declaration: declared('name-resolution', { uses: [{ code: 'ETH_NET_0_1', why: 'reads names' }] }) })).toBe(false)
    expect(opensConnection({ type: 'account', declaration: declared('account') })).toBe(false)
  })

  it('is true for every type that acts as a site does, with or without a declaration', () => {
    for (const [type, kind] of Object.entries(REACH_CLASS_BY_TYPE)) {
      if (kind !== 'open') continue
      expect(opensConnection({ type: type as keyof typeof REACH_CLASS_BY_TYPE }), type).toBe(true)
    }
  })

  it('is decided by what the declaration declares for the types that are the network: a socket kind opens a connection, none does not', () => {
    const net = { capabilities: { net: { https: { connect: ['node.example:443'] } } } }
    for (const [type, kind] of Object.entries(REACH_CLASS_BY_TYPE)) {
      if (kind !== 'egress') continue
      expect(opensConnection({ type: type as keyof typeof REACH_CLASS_BY_TYPE }), type).toBe(false)
      expect(opensConnection({ type: type as keyof typeof REACH_CLASS_BY_TYPE, declaration: declared(type, net) }), type).toBe(true)
    }
  })

  it('is true for a logic type whose declaration declares a socket kind, never decided by the name of a type', () => {
    expect(opensConnection({ type: 'library', declaration: declared('network-node', { capabilities: { net: { tcp: { connect: ['node.example:443'] } } } }) })).toBe(true)
    expect(opensConnection({ type: 'library', declaration: declared('library', { capabilities: { fs: {} } }) })).toBe(false)
  })
})

describe('what a tab loads', () => {
  const groups = OFFICIAL_MODULES.flatMap((module) => Object.keys(module.groups).map((id) => ({ module, id, key: `${module.code}.${id}` })))
  const loaded = groups.filter(({ module, id }) => answerReachesTab(module, id)).map((group) => group.key)

  it('holds every group of a protocol or data-gathering module, and the lookups of every name-resolution module, though not the change of a record', () => {
    const served = groups.filter(({ module, id }) => module.kind === 'protocol' || module.kind === 'data-gathering' || (module.kind === 'name-resolution' && id === 'resolve'))
    expect(served.length).toBeGreaterThan(0)
    expect(served.filter((group) => !loaded.includes(group.key)).map((group) => group.key)).toEqual([])
  })

  it('holds the read group of every node of a network the person reaches through their own computer: the blocks, files and pages an address names', () => {
    for (const code of ['IPFS_0_1', 'IPFS_0_2', 'SWARM_0_1', 'SWARM_0_2', 'ETHFS_0_1']) expect(loaded, code).toContain(`${code}.read`)
  })

  it('holds no group that reads a chain, a price or a model, and none that writes, signs or pays', () => {
    const held = loaded.map((key) => groups.find((group) => group.key === key))
    expect(held.filter((group) => group !== undefined && !['protocol', 'data-gathering', 'name-resolution'].includes(group.module.kind) && group.module.nodeKind !== 'network').map((group) => group?.key)).toEqual([])
    expect(held.filter((group) => group !== undefined && ['write', 'account', 'payments', 'addresses'].includes(group.module.groups[group.id]?.section ?? '')).map((group) => group?.key)).toEqual([])
    for (const key of ['NAMES_0_2.manage', 'ETH_NET_0_1.read', 'BTC_NET_0_1.read', 'GNOSIS_NET_0_1.read', 'ETH_PRICE_0_1.read', 'LLM_0_1.respond', 'IPFS_0_2.store', 'SWARM_0_2.publish', 'ETH_0_1.addresses', 'NOSTR_0_1.public-key']) expect(loaded, key).not.toContain(key)
  })

  it('classes only types of the table, never an id', () => {
    expect([...TAB_PAGE_TYPES].filter((type) => !Object.hasOwn(REACH_CLASS_BY_TYPE, type))).toEqual([])
  })

  it('holds a group no module defines as one no tab loads', () => {
    const [first] = OFFICIAL_MODULES
    expect(first === undefined ? false : answerReachesTab(first, 'no-such-group')).toBe(false)
  })
})
