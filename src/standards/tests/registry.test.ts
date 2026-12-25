import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../registry.js'
import type { StandardModule } from '../module-format.js'
import { keyedModuleJson, moduleJson } from './module-fixture.js'

const net = (): StandardModule => moduleJson() as StandardModule
const keyed = (): StandardModule => keyedModuleJson() as StandardModule

function versioned (code: string): StandardModule {
  const module = moduleJson()
  module.code = code
  return module as StandardModule
}

describe('lookup', () => {
  const registry = createStandardRegistry([net(), keyed()])

  it('finds the module defining a code, and one serving a profile of it', () => {
    expect(registry.lookup('BTC_NET_0_1')?.code).toBe('BTC_NET_0_1')
    expect(registry.lookup('BTC_NET_0_1_READONLY')?.code).toBe('BTC_NET_0_1')
  })

  it('finds nothing for an unknown, malformed or differently versioned code', () => {
    for (const code of ['XMR_0_1', 'BTC_NET_0_2', 'BTC_NET_1_1', 'BTC_NET_01', '', 'BTC_NET_0_1@bisq.eth']) {
      expect(registry.lookup(code)).toBeNull()
    }
  })

  it('finds nothing for a profile the module does not define', () => {
    expect(registry.lookup('BTC_NET_0_1_MEMPOOL')).toBeNull()
    expect(registry.groupsFor('BTC_NET_0_1_MEMPOOL')).toEqual([])
  })

  it('answers a code with the nearest MINOR that serves it, so a newer one changes nothing below it', () => {
    const higher = createStandardRegistry([versioned('FEED_1_3'), versioned('FEED_1_1')])
    expect(higher.lookup('FEED_1_1')?.code).toBe('FEED_1_1')
    expect(higher.lookup('FEED_1_0')?.code).toBe('FEED_1_1')
    expect(higher.lookup('FEED_1_2')?.code).toBe('FEED_1_3')
    expect(higher.lookup('FEED_1_4')).toBeNull()
  })

  it('lists what it holds, and a changed list does not change the registry', () => {
    const list = registry.list() as StandardModule[]
    expect(list.map((m) => m.code).sort()).toEqual(['BTC_NET_0_1', 'NAMES_0_1'])
    list.pop()
    expect(registry.list()).toHaveLength(2)
  })
})

describe('groups and functions', () => {
  const registry = createStandardRegistry([net()])

  it('covers every group for the full code and the profile\'s groups for a profile', () => {
    expect([...registry.groupsFor('BTC_NET_0_1')].sort()).toEqual(['broadcast', 'read'])
    expect(registry.groupsFor('BTC_NET_0_1_READONLY')).toEqual(['read'])
  })

  it('lists the functions of the covered groups, narrowed by a request', () => {
    expect([...registry.functionsFor('BTC_NET_0_1')].sort()).toEqual(['broadcastTransaction', 'getBlockHeight', 'getUTXOs'])
    expect([...registry.functionsFor('BTC_NET_0_1_READONLY')].sort()).toEqual(['getBlockHeight', 'getUTXOs'])
    expect(registry.functionsFor('BTC_NET_0_1', ['broadcast'])).toEqual(['broadcastTransaction'])
    expect(registry.functionsFor('BTC_NET_0_1', ['nope'])).toEqual([])
    expect(registry.functionsFor('XMR_0_1')).toEqual([])
  })
})

describe('checkCall and checkResult', () => {
  const registry = createStandardRegistry([net()])

  it('checks the shape of a call to a function the code covers', () => {
    expect(registry.checkCall('BTC_NET_0_1', 'getUTXOs', [new Uint8Array(4)]).ok).toBe(true)
    expect(registry.checkCall('BTC_NET_0_1', 'getUTXOs', ['76a9']).ok).toBe(false)
  })

  it('refuses a function outside the profile, an unknown one and a prototype name', () => {
    expect(registry.checkCall('BTC_NET_0_1_READONLY', 'broadcastTransaction', [new Uint8Array(1)]).ok).toBe(false)
    expect(registry.checkCall('BTC_NET_0_1', 'nope', []).ok).toBe(false)
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(registry.checkCall('BTC_NET_0_1', name, []).ok).toBe(false)
    }
    expect(registry.checkCall('XMR_0_1', 'getUTXOs', []).ok).toBe(false)
  })

  it('checks a result against the declared type', () => {
    expect(registry.checkResult('BTC_NET_0_1', 'getBlockHeight', 840000).ok).toBe(true)
    expect(registry.checkResult('BTC_NET_0_1', 'getBlockHeight', 'tall').ok).toBe(false)
    expect(registry.checkResult('BTC_NET_0_1_READONLY', 'broadcastTransaction', 'x').ok).toBe(false)
  })
})

describe('risk and descriptions', () => {
  it('raises a risk to the floor of its section and never lowers one', () => {
    const module = moduleJson()
    module.groups.read.risk = 0
    module.groups.broadcast.risk = 9
    const registry = createStandardRegistry([module as StandardModule])
    expect(registry.riskOf('BTC_NET_0_1', 'read')).toBe(2)
    expect(registry.riskOf('BTC_NET_0_1', 'broadcast')).toBe(9)
  })

  it('has no risk for a group the code does not cover', () => {
    const registry = createStandardRegistry([net()])
    expect(registry.riskOf('BTC_NET_0_1_READONLY', 'broadcast')).toBeNull()
    expect(registry.riskOf('BTC_NET_0_1', 'toString')).toBeNull()
    expect(registry.riskOf('XMR_0_1', 'read')).toBeNull()
  })

  it('describes a code for the prompt, with the effective risk of each group', () => {
    const module = moduleJson()
    module.groups.read.risk = 0
    const view = createStandardRegistry([module as StandardModule]).describe('BTC_NET_0_1_READONLY')
    expect(view).toMatchObject({ code: 'BTC_NET_0_1_READONLY', definedBy: 'BTC_NET_0_1', title: 'Bitcoin network', waitWords: 'Asking your Bitcoin node' })
    expect(view?.groups).toEqual([expect.objectContaining({ id: 'read', risk: 2, section: 'read', browserOnly: false, coreAnswered: false })])
    expect(createStandardRegistry().describe('BTC_NET_0_1')).toBeNull()
  })

  it('asks for a confirmation on every call of an account section or an account effect', () => {
    const module = moduleJson()
    module.groups.broadcast.section = 'account'
    module.functions.getUTXOs.effect = 'account'
    const registry = createStandardRegistry([module as StandardModule])
    expect(registry.needsConfirmation('BTC_NET_0_1', 'broadcastTransaction')).toBe(true)
    expect(registry.needsConfirmation('BTC_NET_0_1', 'getUTXOs')).toBe(true)
    expect(registry.needsConfirmation('BTC_NET_0_1', 'getBlockHeight')).toBe(false)
    expect(registry.needsConfirmation('BTC_NET_0_1', 'nope')).toBe(false)
  })
})

describe('browser-only and core-answered', () => {
  const module = keyedModuleJson()
  module.groups.resolve.coreAnswered = true
  const registry = createStandardRegistry([module as StandardModule])

  it('answers at group level without making the module browser-only or core-answered', () => {
    expect(registry.isBrowserOnly('NAMES_0_1')).toBe(false)
    expect(registry.isBrowserOnly('NAMES_0_1', 'internal')).toBe(true)
    expect(registry.isBrowserOnly('NAMES_0_1', 'resolve')).toBe(false)
    expect(registry.isCoreAnswered('NAMES_0_1')).toBe(false)
    expect(registry.isCoreAnswered('NAMES_0_1', 'resolve')).toBe(true)
    expect(registry.isCoreAnswered('NAMES_0_1', 'internal')).toBe(false)
  })

  it('lets a module flag cover every group', () => {
    const whole = moduleJson()
    whole.browserOnly = true
    whole.coreAnswered = true
    const flagged = createStandardRegistry([whole as StandardModule])
    expect(flagged.isBrowserOnly('BTC_NET_0_1', 'read')).toBe(true)
    expect(flagged.isCoreAnswered('BTC_NET_0_1', 'broadcast')).toBe(true)
    expect(flagged.isBrowserOnly('BTC_NET_0_1')).toBe(true)
  })

  it('treats a code nobody defines as neither, and an unknown group as not flagged', () => {
    expect(registry.isBrowserOnly('XMR_0_1')).toBe(false)
    expect(registry.isCoreAnswered('XMR_0_1', 'resolve')).toBe(false)
    expect(registry.isBrowserOnly('NAMES_0_1', 'toString')).toBe(false)
  })

  it('shows the flags on the described groups', () => {
    const groups = registry.describe('NAMES_0_1')?.groups ?? []
    expect(groups.find((g) => g.id === 'internal')).toMatchObject({ browserOnly: true, coreAnswered: false })
    expect(groups.find((g) => g.id === 'resolve')).toMatchObject({ browserOnly: false, coreAnswered: true })
  })
})

describe('keyOf', () => {
  const registry = createStandardRegistry([keyed(), net()])

  it('names the argument the router picks providers by', () => {
    expect(registry.keyOf('NAMES_0_1', 'resolve', ['ens', 'vitalik.eth'])).toEqual({ kind: 'namespace', value: 'ens' })
  })

  it('has no key for a function of a browser-only group, an unkeyed module or an unknown function', () => {
    expect(registry.keyOf('NAMES_0_1', 'reorder', [['a']])).toBeNull()
    expect(registry.keyOf('BTC_NET_0_1', 'getUTXOs', [new Uint8Array(1)])).toBeNull()
    expect(registry.keyOf('NAMES_0_1', 'nope', ['ens'])).toBeNull()
    expect(registry.keyOf('XMR_0_1', 'resolve', ['ens'])).toBeNull()
  })

  it('has no key when the argument is not a string', () => {
    expect(registry.keyOf('NAMES_0_1', 'resolve', [5, 'x'])).toBeNull()
    expect(registry.keyOf('NAMES_0_1', 'resolve', [])).toBeNull()
  })
})

describe('install, uninstall and asView', () => {
  it('installs a valid module and answers for it', () => {
    const registry = createStandardRegistry()
    expect(registry.lookup('BTC_NET_0_1')).toBeNull()
    expect(registry.install(net()).ok).toBe(true)
    expect(registry.lookup('BTC_NET_0_1')).not.toBeNull()
  })

  it('replaces the module of the same code', () => {
    const registry = createStandardRegistry([net()])
    const changed = moduleJson()
    changed.title = 'Bitcoin chain'
    registry.install(changed as StandardModule)
    expect(registry.list()).toHaveLength(1)
    expect(registry.lookup('BTC_NET_0_1')?.title).toBe('Bitcoin chain')
  })

  it('holds its own frozen copy, so neither the caller nor a reader can change what it answers from', () => {
    const original = moduleJson()
    const registry = createStandardRegistry([original as StandardModule])
    original.groups.read.risk = 10
    original.functions.then = original.functions.getBlockHeight
    expect(registry.riskOf('BTC_NET_0_1', 'read')).toBe(2)
    expect(Object.isFrozen(registry.lookup('BTC_NET_0_1'))).toBe(true)
    expect(Object.isFrozen(registry.lookup('BTC_NET_0_1')?.groups.read)).toBe(true)
    expect(() => { (registry.lookup('BTC_NET_0_1') as { title: string }).title = 'x' }).toThrow()
  })

  it('hands back the frozen copy it kept, not the caller\'s object', () => {
    const registry = createStandardRegistry()
    const given = moduleJson()
    const result = registry.install(given as StandardModule)
    expect(result.ok && result.module !== (given as unknown)).toBe(true)
    expect(result.ok && Object.isFrozen(result.module)).toBe(true)
  })

  it('refuses a module holding a value that is not data, without throwing', () => {
    const registry = createStandardRegistry([net()])
    const broken = moduleJson()
    broken.behaviour.vectors[0].expect = { kind: 'equals', value: () => 1 }
    const result = registry.install(broken as StandardModule)
    expect(result).toEqual({ ok: false, errors: ['module: not plain data'] })
    expect(registry.list()).toHaveLength(1)
  })

  it('refuses a module that does not validate and keeps what it held', () => {
    const registry = createStandardRegistry([net()])
    const broken = moduleJson()
    broken.functions.then = broken.functions.getBlockHeight
    const result = registry.install(broken as StandardModule)
    expect(result.ok).toBe(false)
    expect(registry.lookup('BTC_NET_0_1')?.functions).not.toHaveProperty('then')
  })

  it('throws at creation for an invalid module', () => {
    const broken = moduleJson()
    broken.groups.read.risk = 99
    expect(() => createStandardRegistry([broken as StandardModule])).toThrow(/BTC_NET_0_1/)
  })

  it('uninstalls by exact code', () => {
    const registry = createStandardRegistry([net()])
    expect(registry.uninstall('BTC_NET_0_1_READONLY')).toBe(false)
    expect(registry.uninstall('BTC_NET_0_1')).toBe(true)
    expect(registry.lookup('BTC_NET_0_1')).toBeNull()
  })

  it('hands out a view that sees later installs and cannot install', () => {
    const registry = createStandardRegistry()
    const view = registry.asView()
    registry.install(net())
    expect(view.lookup('BTC_NET_0_1')).not.toBeNull()
    expect('install' in view).toBe(false)
    expect('uninstall' in view).toBe(false)
  })
})
