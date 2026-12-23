import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { checkDeclaration, filesOf, runFilesOf } from '../install-plan.js'
import { answersOthers } from '../reach-checks.js'
import { REACH_CLASS_BY_TYPE, SECRET_HOLDERS } from '../reach-tables.js'
import type { DeclarationContext } from '../install-plan.js'
import type { RefusalCode } from '../install-refusals.js'
import { SHA, standardsWith, withUses } from './plan-support.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, resolverDeclaration, seeded } from './support.js'

const CTX: DeclarationContext = { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined }
const codesOf = (declaration: Integration, context: Partial<DeclarationContext> = {}): RefusalCode[] =>
  checkDeclaration(declaration, { ...CTX, ...context }).map((refusal) => refusal.code)
const score = (id = 'score'): Integration => ({ type: 'web3-score', id, name: id, address: 'ipfs://bafy' })
const crypto = (id: string, ...uses: string[]): Integration => withUses({ type: 'crypto', id, name: id, codes: ['NOSTR_0_1'], entry: 'crypto.html' }, ...uses)
const standard = (code: string): Integration => ({ type: 'standard', id: 'std', name: 'Std', code, module: 'std.json', hash: SHA })

describe('a site that cannot name a publisher', () => {
  it('is refused by the check on one declaration, as by the plan', () => {
    expect(codesOf(score(), { origin: 'not an origin' })).toEqual(['unsafe-origin'])
  })
})

describe('the runnable gate', () => {
  it('lets in the types this build runs from their declaration alone', () => {
    const runnable: Integration[] = [
      score(),
      { type: 'catalogue', id: 'c', name: 'C', feed: 'https://feed.example/a.json' },
      { type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' },
      standard('TRADE_0_1@site.example'),
      { ...nodeDeclaration('n', ['BTC_NET_0_1']), entry: 'node.html' },
      { ...nodeDeclaration('n', ['BTC_NET_0_1']), hosting: 'component', module: 'n.wasm', hash: SHA },
      { type: 'account', id: 'a', name: 'A', descriptors: [] },
      { type: 'crypto', id: 'c', name: 'C', codes: ['ETH_0_1', 'NOSTR_0_1', 'BTC_0_1'], entry: 'crypto.html' },
      { type: 'address-list', id: 'l', name: 'L', codes: ['ETH_0_1', 'BTC_0_1'], entry: 'list.html' },
      { type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'] },
      { type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html' },
      { type: 'link-scheme', id: 'm', name: 'M', schemes: ['magnet'] }
    ]
    for (const declaration of runnable) expect(checkDeclaration(declaration, CTX), declaration.type).toEqual([])
  })

  it('refuses every other type with the words of a build that cannot run it yet', () => {
    const others: Integration[] = [
      { type: 'data-gathering', id: 'd', name: 'D', records: ['arw'] }
    ]
    for (const declaration of others) {
      expect(codesOf(declaration), declaration.type).toContain('not-runnable')
    }
    expect(codesOf({ type: 'library', id: 'lib', name: 'Lib', library: 'lib.a@1.0.0', module: 'a.wasm', hash: SHA })).not.toContain('not-runnable')
    expect(checkDeclaration({ type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], hosting: 'component', module: 'd.wasm', hash: SHA }, CTX)[0]?.words).toBe('This version of Orivon cannot run data gathering integrations yet.')
  })

  it('lets in a Crypto and an Address list only for the coins this build runs them for', () => {
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], entry: 'crypto.html' })).toEqual(['wallet-coin'])
    expect(codesOf({ type: 'address-list', id: 'l', name: 'L', codes: ['XMR_0_1'], entry: 'list.html' })).toEqual(['wallet-coin'])
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['NOSTR_0_1', 'XMR_0_1'], entry: 'crypto.html' })).toEqual(['wallet-coin'])
  })

  it('leaves a coin the build does not run to a test build\'s install seam, which skips the gate of what the build can run', () => {
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'], entry: 'crypto.html' }, { skipRunnableGate: true })).toEqual([])
  })

  it('lets in an extension, which runs in the extension host from the .crx it names', () => {
    const extension: Integration = { type: 'extension', id: 'e', name: 'E', crx: 'e.crx', hash: SHA }

    expect(checkDeclaration(extension, CTX)).toEqual([])
    expect(filesOf(extension)).toEqual(['e.crx'])
  })

  it('fetches the icon a declaration names with its files, and does not count it among the files the declaration runs from', () => {
    const search: Integration = { type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s', icon: 'icon.png' }
    expect(filesOf(search)).toEqual(['icon.png'])
    expect(runFilesOf(search)).toEqual([])
    const dashboard: Integration = { type: 'dashboard', id: 'dash', name: 'Dash', entry: 'dash.html', icon: 'icon.png' }
    expect(filesOf(dashboard)).toEqual(['dash.html', 'icon.png'])
    expect(runFilesOf(dashboard)).toEqual(['dash.html'])
  })

  it('lets in a name resolver hosted as a page or as a component, and refuses one hosted as data', () => {
    expect(codesOf(resolverDeclaration('r', ['.sol']))).toEqual([])
    expect(codesOf({ ...resolverDeclaration('r', ['.sol']), hosting: 'component', module: 'r.wasm', hash: SHA })).toEqual([])
    expect(codesOf({ ...resolverDeclaration('r', ['.sol']), hosting: 'data' })).toEqual(['not-runnable'])
  })

  it('lets in a dashboard that names its page, and refuses one that names none or another hosting', () => {
    const dashboard: Integration = { type: 'dashboard', id: 'dash', name: 'Dash', entry: 'dash.html' }

    expect(checkDeclaration(dashboard, CTX)).toEqual([])
    expect(codesOf({ type: 'dashboard', id: 'dash', name: 'Dash' })).toEqual(['not-runnable'])
    expect(checkDeclaration({ type: 'dashboard', id: 'dash', name: 'Dash' }, CTX)[0]?.words).toContain('names no page')
    expect(codesOf({ ...dashboard, hosting: 'component', module: 'd.wasm', hash: SHA })).toEqual(['not-runnable'])
  })

  it('lets in a tunnel that a page hosts and carries TCP', () => {
    const tunnel: Integration = { type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'], entry: 'tunnel.html' }

    expect(checkDeclaration(tunnel, CTX)).toEqual([])
    expect(checkDeclaration({ ...tunnel, kinds: ['tcp', 'udp'] }, CTX)).toEqual([])
    expect(checkDeclaration({ ...tunnel, hosting: 'page' }, CTX)).toEqual([])
  })

  it('still refuses a tunnel a component hosts, with the words of a build that cannot run it yet', () => {
    const tunnel: Integration = { type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'], hosting: 'component', module: 't.wasm', hash: SHA }

    expect(codesOf(tunnel)).toEqual(['not-runnable'])
    expect(checkDeclaration(tunnel, CTX)[0]?.words).toBe('This version of Orivon cannot run tunnel integrations yet.')
  })

  it('lets in an AI agent that names its page, which has no network of its own and reaches the world only through the codes it uses', () => {
    const agent: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }

    expect(checkDeclaration(agent, CTX)).toEqual([])
    expect(checkDeclaration({ ...agent, hosting: 'page' }, CTX)).toEqual([])
    expect(codesOf(withUses(agent, 'ETH_NET_0_1_READONLY'))).toEqual([])
  })

  it('refuses an AI agent that names no page, and one hosted another way, with the words of a build that cannot run it', () => {
    const agent: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
    const { entry: _entry, ...pageless } = agent

    expect(codesOf(pageless as Integration)).toEqual(['no-page'])
    expect(codesOf({ ...agent, hosting: 'component', module: 'a.wasm', hash: SHA })).toEqual(['not-runnable'])
    expect(codesOf({ ...agent, hosting: 'data' })).toEqual(['not-runnable'])
    expect(checkDeclaration({ ...agent, hosting: 'component', module: 'a.wasm', hash: SHA }, CTX)[0]?.words).toBe('This version of Orivon cannot run AI agent integrations yet.')
  })

  it('refuses an AI agent that names no panel, or a panel outside its bundle, saying the person could never open it', () => {
    const agent: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
    const { panel: _panel, ...unopenable } = agent
    const refusals = checkDeclaration(unopenable as Integration, CTX)
    expect(refusals.map((refusal) => refusal.code)).toEqual(['no-page'])
    expect(refusals[0]?.words).toBe('Helper names no page to ask it through, so it could not be opened and cannot be added.')
    const outside = checkDeclaration({ ...agent, panel: 'data:text/html,hello' }, CTX)
    expect(outside.map((refusal) => refusal.code)).toEqual(['no-page'])
    expect(outside[0]?.words).toContain('not a file of its own site')
    expect(checkDeclaration({ ...agent, panel: 'panel/ask.html' }, CTX)).toEqual([])
  })

  it('refuses a tunnel that carries only datagrams, because no opener for them exists', () => {
    const tunnel: Integration = { type: 'tunnel', id: 't', name: 'T', kinds: ['udp'], entry: 'tunnel.html' }

    expect(codesOf(tunnel)).toEqual(['not-runnable'])
    expect(checkDeclaration(tunnel, CTX)[0]?.words).toContain('only datagrams')
  })

  it('refuses a component-hosted data gatherer, which provides no code to test, and a component-hosted tunnel', () => {
    expect(codesOf({ type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], hosting: 'component', module: 'd.wasm', hash: SHA })).toContain('not-runnable')
    expect(codesOf({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'], hosting: 'component', module: 't.wasm', hash: SHA })).toContain('not-runnable')
  })

  it('refuses a runnable type hosted another way', () => {
    expect(codesOf({ ...nodeDeclaration('n', ['BTC_NET_0_1']), hosting: 'data' })).toContain('not-runnable')
    expect(codesOf({ ...score(), hosting: 'page', entry: 'score.html' })).toContain('not-runnable')
  })
})

describe('cycles', () => {
  const resolver = withUses(resolverDeclaration('sol', ['.sol']), 'ETH_NET_0_1_READONLY')
  const node = (id: string, codes: string[], ...uses: string[]): Integration => withUses(nodeDeclaration(id, codes), ...uses)
  const rows = seeded(installed(node('eth', ['ETH_NET_0_1_READONLY'], 'NAMES_0_1'), 'ETH_NET_0_1_READONLY'))

  it('refuses a declaration that closes a chain with a row already there, naming both', () => {
    const refusals = checkDeclaration(resolver, { ...CTX, entries: rows })
    expect(refusals.map((refusal) => refusal.code)).toContain('cycle')
    expect(refusals.find((refusal) => refusal.code === 'cycle')?.words).toMatch(/SOL.*ETH|ETH.*SOL/)
  })

  it('counts a built-in beside the installed rows', () => {
    const entries = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'], uses: [{ code: 'NAMES_0_1' }] }))
    expect(codesOf(resolver, { entries })).toContain('cycle')
  })

  it('refuses a declaration that uses the code it provides', () => {
    expect(codesOf(withUses(resolverDeclaration('self', ['.x']), 'NAMES_0_1'))).toContain('cycle')
  })

  it('refuses the declarations of one step that need each other, though neither is in the registry', () => {
    const a = node('a', ['A_NET_0_1'], 'B_NET_0_1')
    const b = node('b', ['B_NET_0_1'], 'A_NET_0_1')
    expect(codesOf(a, { alongside: [a, b] })).toContain('cycle')
    expect(codesOf(a)).not.toContain('cycle')
  })

  it('replaces a row of the same id rather than counting it beside the declaration', () => {
    const entries = seeded(installed(node('same', ['A_NET_0_1'], 'B_NET_0_1'), 'A_NET_0_1'))
    expect(codesOf(node('same', ['A_NET_0_1']), { entries })).not.toContain('cycle')
    expect(codesOf(node('same', ['B_NET_0_1'], 'A_NET_0_1'), { entries })).not.toContain('cycle')
  })

  it('finds the cycle through the declaration though another cycle shares its rows', () => {
    const entries = seeded(
      installed(node('x', ['X_NET_0_1'], 'Y_NET_0_1', 'Z_NET_0_1'), 'X_NET_0_1'),
      installed(node('y', ['Y_NET_0_1'], 'X_NET_0_1'), 'Y_NET_0_1')
    )
    expect(codesOf(node('d', ['Z_NET_0_1'], 'X_NET_0_1'), { entries })).toContain('cycle')
  })

  describe('a node offered from a name whose resolver reads through it', () => {
    const ethereum = (...codes: string[]): Integration => ({ ...nodeDeclaration('eth', codes), entry: 'node.html' })
    const resolverRow = builtIn('ens', 'name-resolution', '.eth', { uses: [{ code: 'ETH_NET_0_1_READONLY' }] })
    const withResolver = seeded(resolverRow)
    const fromName = { ...CTX, origin: 'https://mynode.eth', entries: withResolver }

    it('is refused, naming the node, the resolver and the name, for it could only start after a resolver had read its own name', () => {
      const refusal = checkDeclaration(ethereum('ETH_NET_0_1'), fromName).find((each) => each.code === 'cycle')
      expect(refusal?.words).toContain('ETH')
      expect(refusal?.words).toContain('ENS')
      expect(refusal?.words).toContain('mynode.eth')
    })

    it('is refused for the read-only code alone', () => {
      expect(codesOf(ethereum('ETH_NET_0_1_READONLY'), fromName)).toContain('cycle')
    })

    it('is let in from an address that is not read through the resolver, and for another network from a .eth name', () => {
      expect(codesOf(ethereum('ETH_NET_0_1'), { entries: withResolver })).not.toContain('cycle')
      expect(codesOf(ethereum('BTC_NET_0_1'), fromName)).not.toContain('cycle')
    })

    it('is let in when no resolver of the name\'s namespace is in the registry, whatever the namespace is', () => {
      expect(codesOf(ethereum('ETH_NET_0_1'), { origin: 'https://mynode.eth' })).not.toContain('cycle')
      expect(codesOf(ethereum('ETH_NET_0_1'), { origin: 'https://mynode.sol', entries: withResolver })).not.toContain('cycle')
    })

    it('is refused on the fly as at install, whatever else is in the registry', () => {
      expect(codesOf(ethereum('ETH_NET_0_1'), { ...fromName, entries: seeded(resolverRow, installed(node('other', ['ETH_NET_0_1_READONLY'], 'NAMES_0_1'), 'ETH_NET_0_1_READONLY')) })).toContain('cycle')
    })
  })

  it('leaves a cycle the registry already holds to the install that made it', () => {
    const entries = seeded(
      installed(node('x', ['X_NET_0_1'], 'Y_NET_0_1'), 'X_NET_0_1'),
      installed(node('y', ['Y_NET_0_1'], 'X_NET_0_1'), 'Y_NET_0_1')
    )
    expect(codesOf(node('fresh', ['Z_NET_0_1']), { entries })).not.toContain('cycle')
    expect(codesOf(node('fresh', ['Z_NET_0_1'], 'X_NET_0_1'), { entries })).not.toContain('cycle')
  })
})

describe('the module kind of a provided code', () => {
  it('refuses a type that provides a code another kind of integration implements', () => {
    expect(codesOf(nodeDeclaration('n', ['NAMES_0_1']))).toContain('wrong-kind')
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['BTC_NET_0_1'] })).toContain('wrong-kind')
    expect(checkDeclaration(nodeDeclaration('n', ['NAMES_0_1']), CTX).find((refusal) => refusal.code === 'wrong-kind')?.words)
      .toBe('NAMES_0_1 is defined for name resolution integrations, not for a network node.')
  })

  it('refuses a node that provides PROTOCOL_0_1, which only a protocol answers, and a site that defines it as its own', () => {
    const words = checkDeclaration(nodeDeclaration('n', ['PROTOCOL_0_1']), CTX).find((refusal) => refusal.code === 'wrong-kind')?.words
    expect(words).toBe('PROTOCOL_0_1 is defined for protocol integrations, not for a network node.')
    expect(codesOf(standard('PROTOCOL_0_1'), { origin: 'https://bisq.eth' })).toEqual(['official-code'])
  })

  it('refuses an address list that lists a code which is not a crypto code', () => {
    expect(codesOf({ type: 'address-list', id: 'l', name: 'L', codes: ['BTC_NET_0_1'] })).toContain('wrong-kind')
    expect(codesOf({ type: 'address-list', id: 'l', name: 'L', codes: ['XMR_0_1@bisq.eth'] })).not.toContain('wrong-kind')
  })

  it('accepts a code of the right kind, a profile of it, and a code nobody defines yet', () => {
    expect(codesOf(nodeDeclaration('n', ['BTC_NET_0_1', 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1']))).not.toContain('wrong-kind')
    expect(codesOf(nodeDeclaration('n', ['UNHEARD_NET_0_1']))).not.toContain('wrong-kind')
    expect(codesOf(resolverDeclaration('r', ['.sol']))).not.toContain('wrong-kind')
  })

  it('refuses a provided code the core answers itself, whatever its kind', () => {
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['CRYPTO_ACCESS_0_1'], entry: 'crypto.html' }, { skipRunnableGate: true })).toEqual(['core-answered'])
  })

  it('refuses a provider of a browser-only code, whatever its kind', () => {
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['PASSWORD_0_1'], entry: 'crypto.html' }, { skipRunnableGate: true })).toEqual(['core-answered'])
  })

  it('refuses a code whose every group the core answers, and keeps one whose groups it answers in part', () => {
    const base = OFFICIAL_MODULES.find((module) => module.code === 'BTC_PRICE_0_1') as StandardModule
    const group = base.groups.read as StandardModule['groups'][string]
    const all = { ...base, code: 'ALLCORE_NET_0_1@bisq.eth', groups: { read: { ...group, coreAnswered: true } } } as StandardModule
    const some = {
      ...base,
      code: 'SOMECORE_NET_0_1@bisq.eth',
      groups: { read: { ...group, coreAnswered: true }, more: { ...group } },
      functions: { ...base.functions, other: { ...(base.functions.price as StandardModule['functions'][string]), group: 'more' } }
    } as StandardModule
    const standards = { view: createStandardRegistry([...OFFICIAL_MODULES, all, some]).asView() }
    expect(codesOf(nodeDeclaration('n', ['ALLCORE_NET_0_1@bisq.eth']), { standards })).toContain('core-answered')
    expect(codesOf(nodeDeclaration('n', ['SOMECORE_NET_0_1@bisq.eth']), { standards })).not.toContain('core-answered')
  })

  it('keeps a Crypto of ETH_0_1, though the core answers its series group', () => {
    const crypto: Integration = { type: 'crypto', id: 'c', name: 'C', codes: ['ETH_0_1'], entry: 'crypto.html' }
    expect(codesOf(crypto, { skipRunnableGate: true })).not.toContain('core-answered')
  })
})

describe('who may define a code', () => {
  it('accepts a standard whose definer is the site that offers it, and refuses it from any other origin', () => {
    const declaration = standard('CALC_0_1@component-logic.eth')
    expect(checkDeclaration(declaration, { ...CTX, origin: 'https://component-logic.eth' })).toEqual([])
    const refused = checkDeclaration(declaration, { ...CTX, origin: 'https://other.eth' })
    expect(refused.map((refusal) => refusal.code)).toEqual(['foreign-definer'])
    expect(refused[0]?.words).toBe('CALC_0_1@component-logic.eth can be defined only by component-logic.eth, and this site is other.eth.')
  })

  it('refuses a subdomain, another port and another scheme of the definer', () => {
    const declaration = standard('CALC_0_1@bisq.eth')
    for (const origin of ['https://app.bisq.eth', 'https://bisq.eth:8443', 'http://bisq.eth']) {
      expect(codesOf(declaration, { origin }), origin).toEqual(['foreign-definer'])
    }
  })

  it('refuses a bare code from a site, and says to write the site as definer', () => {
    const refused = checkDeclaration(standard('CALC_0_1'), { ...CTX, origin: 'https://bisq.eth' })
    expect(refused.map((refusal) => refusal.code)).toEqual(['bare-code'])
    expect(refused[0]?.words).toContain('CALC_0_1@bisq.eth')
  })

  it('refuses a bare code Orivon ships, with its own words', () => {
    for (const code of ['IPFS_0_1', 'ETH_NET_0_1']) {
      expect(codesOf(standard(code), { origin: 'https://bisq.eth' }), code).toEqual(['official-code'])
    }
  })
})

describe('an integration that has the network', () => {
  /** What has the network: a declared member that reaches one, the socket kinds of `net` among them. A declaration without one opens no connection of its own. */
  const reaching = { capabilities: { net: { https: { connect: ['relay.example:443'] } } } }
  const node = (...uses: string[]): Integration => withUses({ ...nodeDeclaration('n', ['BTC_NET_0_1']), ...reaching } as Integration, ...uses)
  const refusedFor = (declaration: Integration): RefusalCode[] => codesOf(declaration).filter((code) => code !== 'not-runnable' && code !== 'no-page')

  it('cannot use a crypto code, an address code, an Account or a payment', () => {
    for (const code of ['XMR_0_1@bisq.eth', 'LIST_0_1@bisq.eth', 'SIGN_0_1@bisq.eth', 'PAY_0_1@bisq.eth']) {
      expect(refusedFor(node(code)), code).toEqual(['egress-keys'])
    }
    expect(refusedFor(withUses({ type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], ...reaching } as Integration, 'XMR_0_1@bisq.eth'))).toEqual(['egress-keys'])
    expect(refusedFor(withUses({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'], ...reaching } as Integration, 'PAY_0_1@bisq.eth'))).toEqual(['egress-keys'])
  })

  it('holds a protocol to the same: it has the network, so it cannot use your keys or payments either', () => {
    const protocol = (...uses: string[]): Integration => withUses({ type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html', ...reaching } as Integration, ...uses)
    expect(refusedFor(protocol('XMR_0_1@bisq.eth'))).toEqual(['egress-keys'])
    expect(checkDeclaration(protocol('PAY_0_1@bisq.eth'), CTX).find((refusal) => refusal.code === 'egress-keys')?.words).toBe('A protocol cannot use your keys or payments (PAY_0_1@bisq.eth).')
    expect(refusedFor(protocol('ETH_NET_0_1_READONLY'))).toEqual([])
  })

  it('may use what the person confirms on every call when it opens no connection of its own: it declares no socket kind, as a node that reads Ethereum through the person\'s nodes', () => {
    const quiet = (...uses: string[]): Integration => withUses<Integration>({ type: 'network-node', id: 'n', name: 'N', codes: ['ETH_NET_0_1'] }, ...uses)
    expect(refusedFor(quiet('ETH_0_1_PLAN'))).toEqual([])
    expect(refusedFor(quiet('SIGN_0_1@bisq.eth', 'PAY_0_1@bisq.eth'))).toEqual([])
  })

  it('cannot use them once it declares a socket kind, whatever else it declares: only a declaration with none gives the connections up', () => {
    const named = (...uses: string[]): Integration => withUses<Integration>({ type: 'network-node', id: 'n', name: 'N', codes: ['ETH_NET_0_1'], capabilities: { net: { https: { connect: ['relay.example:443'] } } } }, ...uses)
    expect(refusedFor(named('ETH_0_1'))).toEqual(['egress-keys'])
    const tunnel = withUses<Integration>({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'] }, 'PAY_0_1@bisq.eth')
    expect(refusedFor(tunnel)).toEqual([])
  })

  it('cannot use them when it declares a member that reaches a network, whatever its type', () => {
    for (const capabilities of [{ fetch: {} }, { net: { https: { connect: ['relay.example'] } } }, { web: { isolated: ['https://other.example'] } }]) {
      const declaration = withUses({ ...resolverDeclaration('r', ['fix']), capabilities } as Integration, 'PAY_0_1@bisq.eth')
      expect(refusedFor(declaration), JSON.stringify(capabilities)).toContain('egress-keys')
    }
    // A node that answers chain reads has no output a tab loads, so only what it declares decides, and a member that reaches no network is not one.
    expect(refusedFor(withUses({ ...nodeDeclaration('n', ['BTC_NET_0_1']), capabilities: { clipboard: {} } } as Integration, 'PAY_0_1@bisq.eth'))).not.toContain('egress-keys')
  })

  it('is held to what a keys holder is held to as well, when it holds keys and declares such a member', () => {
    const list = withUses({ type: 'address-list', id: 'l', name: 'L', codes: ['ETH_0_1'], entry: 'list.html', capabilities: { fetch: {} } } as Integration, 'NAMES_0_1', 'XMR_0_1@bisq.eth')
    expect(codesOf(list).filter((code) => code !== 'not-runnable')).toEqual(['egress-keys', 'sends-out', 'not-orivons-code'])
  })

  it('says it in the words of the type', () => {
    const words = checkDeclaration(node('XMR_0_1@bisq.eth'), CTX).find((refusal) => refusal.code === 'egress-keys')?.words
    expect(words).toBe('A network node cannot use your keys or payments (XMR_0_1@bisq.eth).')
  })

  it('may use a code that reads, an optional one included', () => {
    expect(refusedFor(node('ETH_NET_0_1_READONLY', 'QUOTE_0_1@bisq.eth', 'NAMES_0_1'))).toEqual([])
    expect(refusedFor(node('IPFS_0_1'))).toEqual([])
  })

  it('cannot use a code nobody defines yet, since what it reaches is not known', () => {
    expect(refusedFor(node('UNHEARD_0_1@bisq.eth'))).toEqual(['unknown-reach'])
    const words = checkDeclaration(node('UNHEARD_0_1@bisq.eth'), CTX).find((refusal) => refusal.code === 'unknown-reach')?.words
    expect(words).toBe('A network node cannot use UNHEARD_0_1@bisq.eth yet: Orivon does not know what it reaches.')
  })

  it('cannot use a code a standard of the same step defines but the registry does not hold yet', () => {
    const defining = standard('KEYS_0_1@site.example')
    expect(refusedFor(node('KEYS_0_1@site.example'))).toEqual(['unknown-reach'])
    expect(codesOf(node('KEYS_0_1@site.example'), { alongside: [defining] })).toContain('unknown-reach')
  })
})

describe('an integration whose output a tab loads', () => {
  // A tab is a site with the network, so what such an integration puts in a page or a record can leave, whatever its declaration asks for.
  const refusedFor = (declaration: Integration): RefusalCode[] => codesOf(declaration).filter((code) => code !== 'not-runnable' && code !== 'no-page' && code !== 'unroutable-namespace')
  const protocol = (...uses: string[]): Integration => withUses<Integration>({ type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html' }, ...uses)
  // The codes that give standing knowledge of the person's address, or are a Crypto's: refused to what passes data on. The rest are confirmed on a sheet at every call.
  const ADDRESS_CODES = ['ETH_0_1', 'NOSTR_0_1', 'XMR_0_1@bisq.eth', 'LIST_0_1@bisq.eth']
  const CONFIRMED_CODES = ['ETH_0_1_PLAN', 'SIGN_0_1@bisq.eth', 'PAY_0_1@bisq.eth']
  const KEY_CODES = [...ADDRESS_CODES, ...CONFIRMED_CODES]

  it('refuses a protocol that declares no network every code that gives it standing knowledge of an address, in the words of the type', () => {
    for (const code of ADDRESS_CODES) expect(refusedFor(protocol(code)), code).toEqual(['egress-keys'])
    for (const code of CONFIRMED_CODES) expect(refusedFor(protocol(code)), code).toEqual([])
    expect(checkDeclaration(protocol('ETH_0_1'), CTX).find((refusal) => refusal.code === 'egress-keys')?.words).toBe('A protocol cannot use your keys or payments (ETH_0_1).')
    expect(refusedFor(protocol('ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1'))).toEqual([])
  })

  it('refuses the same to a name resolver, and to a node that answers reads of IPFS, Swarm or EthFS, whose answers decide what a tab loads', () => {
    const resolvers = [resolverDeclaration('r', ['fix']), { ...resolverDeclaration('r', ['fix']), codes: ['NAMES_0_3'] } as Integration]
    for (const resolver of resolvers) for (const code of ADDRESS_CODES) expect(refusedFor(withUses(resolver, code)), code).toEqual(['egress-keys'])
    for (const provided of ['IPFS_0_1', 'IPFS_0_2', 'SWARM_0_1', 'SWARM_0_2', 'ETHFS_0_1']) {
      for (const code of ['ETH_0_1', 'NOSTR_0_1']) expect(refusedFor(withUses(nodeDeclaration('n', [provided]), code)), `${provided} ${code}`).toEqual(['egress-keys'])
    }
    expect(checkDeclaration(withUses(resolverDeclaration('r', ['fix']), 'NOSTR_0_1'), CTX).find((refusal) => refusal.code === 'egress-keys')?.words).toBe('A name resolution cannot use your keys or payments (NOSTR_0_1).')
  })

  it('refuses it whichever answering code is among those a node provides', () => {
    expect(refusedFor(withUses(nodeDeclaration('n', ['BTC_NET_0_1', 'IPFS_0_2']), 'ETH_0_1'))).toEqual(['egress-keys'])
  })

  it('lets a tunnel, which provides nothing, use the wallet\'s codes', () => {
    for (const code of KEY_CODES) expect(refusedFor(withUses<Integration>({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'] }, code)), code).toEqual([])
  })

  it('lets the storage node the browser pairs with the wallet pay for its writes from the calling site\'s address, and refuses it the address itself', () => {
    const writer = (...uses: string[]): Integration => withUses(nodeDeclaration('n', ['ETHFS_0_1']), ...uses)
    expect(refusedFor(writer('ETH_NET_0_1_READONLY', 'ETH_0_1_PLAN'))).toEqual([])
    expect(refusedFor(writer('ETH_NET_0_1_READONLY', 'ETH_0_1'))).toEqual(['egress-keys'])
  })

  it('lets one that reads through the codes that reach no key use them, whatever it provides', () => {
    expect(refusedFor(withUses(resolverDeclaration('r', ['fix']), 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1'))).toEqual([])
    expect(refusedFor(withUses(nodeDeclaration('n', ['IPFS_0_2']), 'ETH_NET_0_1_READONLY'))).toEqual([])
  })

  it('refuses a code nobody defines yet to one a tab loads, since what it reaches is not known', () => {
    expect(refusedFor(protocol('UNHEARD_0_1@bisq.eth'))).toEqual(['unknown-reach'])
  })
})

describe('an integration whose answers other principals may call', () => {
  // A site or an integration that calls it names itself, so what the provider knows can be put into the answer a price, bytes or text has room for.
  const refusedFor = (declaration: Integration): RefusalCode[] => codesOf(declaration).filter((code) => code !== 'not-runnable' && code !== 'no-page')
  const price = (...uses: string[]): Integration => withUses(nodeDeclaration('p', ['ETH_PRICE_0_1']), ...uses)
  const view = standardsWith().view

  it('is refused the codes that give it the person\'s address with no sheet: a price node using the wallet\'s Ethereum code or the Nostr code', () => {
    expect(refusedFor(price('ETH_0_1'))).toEqual(['egress-keys'])
    expect(refusedFor(price('NOSTR_0_1'))).toEqual(['egress-keys'])
    expect(checkDeclaration(price('ETH_0_1'), CTX).find((refusal) => refusal.code === 'egress-keys')?.words).toBe('A network node cannot use your keys or payments (ETH_0_1).')
  })

  it('is refused any code of a Crypto a third party defines, and a code the browser does not define', () => {
    expect(refusedFor(price('XMR_0_1@bisq.eth'))).toEqual(['egress-keys'])
    expect(refusedFor(price('LIST_0_1@bisq.eth'))).toEqual(['egress-keys'])
    expect(refusedFor(price('UNHEARD_0_1@bisq.eth'))).toEqual(['unknown-reach'])
  })

  it('may use what the person confirms on every call, and the plan a site pays from its own address', () => {
    expect(refusedFor(price('ETH_0_1_PLAN'))).toEqual([])
    expect(refusedFor(price('SIGN_0_1@bisq.eth', 'PAY_0_1@bisq.eth'))).toEqual([])
    expect(refusedFor(price('ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1'))).toEqual([])
  })

  it('is refused a group of the account section, and keeps the plan of storage and the payments: no signing group reaches a declaration that answers others', () => {
    expect(refusedFor(price('SIGNER_0_1@bisq.eth'))).toEqual(['egress-keys'])
    expect(checkDeclaration(price('SIGNER_0_1@bisq.eth'), CTX).find((refusal) => refusal.code === 'egress-keys')?.words).toBe('A network node cannot use your keys or payments (SIGNER_0_1@bisq.eth).')
    expect(refusedFor(price('ETH_0_1_PLAN'))).toEqual([])
    expect(refusedFor(price('PAY_0_1@bisq.eth'))).toEqual([])
  })

  it('is refused a profile of the wallet\'s own code that signs, as a group of a third party\'s', () => {
    const eth = OFFICIAL_MODULES.find((module) => module.code === 'ETH_0_1') as StandardModule
    const signOnly = { ...eth, profiles: { ...eth.profiles, SIGN: ['sign'] } } as unknown as StandardModule
    const context = { standards: { view: createStandardRegistry([...OFFICIAL_MODULES.filter((module) => module.code !== 'ETH_0_1'), signOnly]).asView() } }
    expect(codesOf(price('ETH_0_1_SIGN'), context).filter((code) => code === 'egress-keys')).toEqual(['egress-keys'])
    expect(codesOf(price('ETH_0_1_PLAN'), context)).not.toContain('egress-keys')
  })

  it('is refused every key code once it also declares a network kind', () => {
    const connects = { net: { https: { connect: ['relay.example:443'] } } }
    for (const code of ['ETH_0_1_PLAN', 'SIGN_0_1@bisq.eth', 'PAY_0_1@bisq.eth']) expect(refusedFor({ ...price(code), capabilities: connects } as Integration), code).toEqual(['egress-keys'])
  })

  it('leaves the types that hold keys as they were: a Crypto using the wallet\'s code is judged by the secret holder rules, not these', () => {
    expect(codesOf(crypto('c', 'ETH_0_1'))).not.toContain('egress-keys')
    expect(codesOf(crypto('c', 'ETH_NET_0_1_READONLY'))).toEqual([])
  })

  it('counts a provided code the browser holds no definition of as one others may call, and one the browser alone calls as not', () => {
    expect(answersOthers(nodeDeclaration('n', ['ETH_PRICE_0_1']), view)).toBe(true)
    expect(answersOthers(nodeDeclaration('n', ['UNHEARD_0_1@bisq.eth']), view)).toBe(true)
    expect(answersOthers(nodeDeclaration('n', ['HOODI_NET_0_1']), view)).toBe(false)
    expect(answersOthers({ type: 'account', id: 'a', name: 'A', descriptors: [] }, view)).toBe(false)
    expect(answersOthers({ type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'] }, view)).toBe(false)
    expect(answersOthers({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'] }, view)).toBe(false)
    expect(refusedFor(withUses(nodeDeclaration('n', ['HOODI_NET_0_1']), 'ETH_0_1'))).toEqual([])
    expect(refusedFor(withUses(nodeDeclaration('n', ['UNHEARD_0_1@bisq.eth']), 'ETH_0_1'))).toEqual(['egress-keys'])
  })
})

describe('a logic integration that holds keys or addresses', () => {
  const refusedFor = (...uses: string[]): RefusalCode[] => codesOf(crypto('c', ...uses)).filter((code) => code !== 'not-runnable')
  const words = (use: string): string => checkDeclaration(crypto('c', use), CTX).filter((refusal) => refusal.code === 'sends-out').map((refusal) => refusal.words).join(' | ')

  it('may read through the codes Orivon ships, on the profile that only reads', () => {
    expect(refusedFor('BTC_NET_0_1_READONLY', 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1', 'ETH_PRICE_0_1', 'WEB3_SCORE_0_1')).toEqual([])
  })

  it('cannot send what it sees out through a read whose argument picks where it goes', () => {
    expect(words('NAMES_0_1')).toBe('A crypto cannot use NAMES_0_1, which can send what it sees out through name lookups.')
    expect(words('SWARM_0_1')).toBe('A crypto cannot use SWARM_0_1, which can send what it sees out through Swarm reads.')
    expect(words('IPFS_0_1')).toContain('through IPFS reads')
  })

  it('cannot send what it sees out through a model call, which carries a whole conversation to a provider', () => {
    expect(words('LLM_0_1')).toBe('A crypto cannot use LLM_0_1, which can send what it sees out through your AI model.')
    expect(codesOf(withUses({ type: 'account', id: 'a', name: 'A', descriptors: [] }, 'LLM_0_1'))).toContain('sends-out')
  })

  it('cannot use a code that writes', () => {
    expect(words('IPFS_0_1')).toContain('through IPFS (add)')
    expect(words('BTC_NET_0_1')).toBe('A crypto cannot use BTC_NET_0_1, which can send data out through Bitcoin (broadcast).')
    expect(words('ETH_NET_0_1')).toContain('Ethereum (broadcast)')
    expect(words('ETH_0_1')).toBe('A crypto cannot use ETH_0_1, which can send data out through Ethereum (a series of transactions you confirm). | A crypto cannot use ETH_0_1, which can send data out through the wallet (store data in transactions you confirm).')
  })

  it('cannot use a code Orivon does not define, or one it has not classified', () => {
    expect(refusedFor('UNHEARD_0_1@bisq.eth')).toEqual(['not-orivons-code'])
    expect(refusedFor('QUOTE_0_1@bisq.eth')).toEqual(['not-orivons-code'])
    const open = OFFICIAL_MODULES.find((module) => module.code === 'BTC_PRICE_0_1') as StandardModule
    const grown = { ...open, functions: { ...open.functions, frobnicate: open.functions.price } } as StandardModule
    const standards = { view: createStandardRegistry([...OFFICIAL_MODULES.filter((module) => module !== open), grown]).asView() }
    expect(codesOf(crypto('c', 'BTC_PRICE_0_1'), { standards })).toContain('sends-out')
  })

  it('is held to the same by an address list and an Account', () => {
    const list = withUses({ type: 'address-list', id: 'l', name: 'L', codes: ['XMR_0_1@bisq.eth'] }, 'NAMES_0_1')
    expect(codesOf(list)).toContain('sends-out')
    expect(codesOf(withUses({ type: 'account', id: 'a', name: 'A', descriptors: [] }, 'IPFS_0_1'))).toContain('sends-out')
  })
})

describe('a code that reaches keys, beside a code that can send data out', () => {
  const quiet = (...uses: string[]): Integration => withUses<Integration>({ type: 'network-node', id: 'n', name: 'N', codes: ['GNOSIS_NET_0_1'] }, ...uses)
  const refusedFor = (declaration: Integration): RefusalCode[] => codesOf(declaration).filter((code) => code !== 'not-runnable' && code !== 'no-page')
  const wordsOf = (declaration: Integration): string[] => checkDeclaration(declaration, CTX).filter((refusal) => refusal.code === 'sends-out').map((refusal) => refusal.words)

  it('is refused to a node that opens no connection: its keys are not beside a code that can place what it learns on a network', () => {
    expect(refusedFor(quiet('PAY_0_1@bisq.eth', 'IPFS_0_1'))).toEqual(['sends-out', 'sends-out'])
    expect(wordsOf(quiet('PAY_0_1@bisq.eth', 'IPFS_0_1'))).toEqual([
      'A network node cannot use IPFS_0_1, which can send what it sees out through IPFS reads, while it uses your keys or payments (PAY_0_1@bisq.eth).',
      'A network node cannot use IPFS_0_1, which can send data out through IPFS (add), while it uses your keys or payments (PAY_0_1@bisq.eth).'
    ])
    expect(refusedFor(quiet('PAY_0_1@bisq.eth', 'ETH_NET_0_1'))).toEqual(['sends-out'])
    expect(refusedFor(quiet('BTC_NET_0_1', 'SIGN_0_1@bisq.eth'))).toEqual(['sends-out'])
  })

  it('is refused whichever code is the key: the wallet\'s own groups that carry data out (a plan) count as data out beside another key code', () => {
    const words = wordsOf(quiet('PAY_0_1@bisq.eth', 'ETH_0_1_PLAN'))
    expect(words).toEqual([
      'A network node cannot use ETH_0_1_PLAN, which can send data out through the wallet (store data in transactions you confirm), while it uses your keys or payments (PAY_0_1@bisq.eth).'
    ])
  })

  it('is read from the same list for any other type that is not asked about as a site: a name resolver, a payment, a protocol', () => {
    expect(refusedFor(withUses(resolverDeclaration('r', ['fix']), 'PAY_0_1@bisq.eth', 'IPFS_0_1'))).toContain('sends-out')
    expect(refusedFor(withUses({ type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'] }, 'ETH_0_1', 'IPFS_0_1'))).toContain('sends-out')
    expect(refusedFor(withUses<Integration>({ type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html' }, 'PAY_0_1@bisq.eth', 'IPFS_0_1'))).toContain('sends-out')
  })

  describe('for an AI agent, which may hold both', () => {
    const agent = (id: string, ...uses: string[]): Integration => withUses<Integration>({ type: 'ai-agent', id, name: 'Helper', entry: 'index.html', panel: 'panel.html' }, ...uses)

    it('refuses neither the wallet nor the reads and writes beside it, whichever site offers the agent', () => {
      for (const origin of [ORIGIN, 'https://other.example']) {
        expect(codesOf(agent('helper', 'ETH_0_1', 'BTC_0_1', 'WEB_FETCH_0_1', 'NAMES_0_3', 'IPFS_0_1', 'SWARM_0_4', 'ETH_NET_0_1'), { origin })).toEqual([])
        expect(codesOf(agent('helper', 'PAY_0_1@bisq.eth', 'WEB_FETCH_0_1'), { origin })).toEqual([])
      }
    })

    it('still refuses it the wallet when it declares a way out of its own, which no question of the browser sees', () => {
      const own = { ...agent('helper', 'ETH_0_1', 'WEB_FETCH_0_1'), capabilities: { net: { https: { connect: ['*:443'] } } } } as Integration
      expect(codesOf(own)).toEqual(['egress-keys'])
    })
  })

  it('is refused to every other type that opens no connection of its own and acts as no site does', () => {
    const kinds: readonly Integration[] = [
      { type: 'network-node', id: 'n', name: 'N', codes: ['GNOSIS_NET_0_1'], entry: 'node.html' },
      { type: 'name-resolution', id: 'r', name: 'R', namespaces: ['fix'], codes: ['NAMES_0_1'], entry: 'resolver.html' },
      { type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'], entry: 'pay.html' },
      { type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'], entry: 'tunnel.html' },
      { type: 'data-gathering', id: 'd', name: 'D', records: ['arw'], entry: 'gather.html' },
      { type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html' },
      { type: 'library', id: 'l', name: 'L', module: 'lib.wasm', hash: SHA, exports: [] },
      { type: 'standard', id: 's', name: 'S', code: 'TRADE_0_1@site.example', module: 'std.json', hash: SHA }
    ] as unknown as readonly Integration[]
    const open = (Object.keys(REACH_CLASS_BY_TYPE) as Array<Integration['type']>).filter((type) => REACH_CLASS_BY_TYPE[type] === 'open' || SECRET_HOLDERS.has(type) || type === 'ai-agent')
    expect([...kinds.map((kind) => kind.type), ...open].sort()).toEqual(Object.keys(REACH_CLASS_BY_TYPE).sort())
    for (const kind of kinds) expect(wordsOf(withUses(kind, 'PAY_0_1@bisq.eth', 'WEB_FETCH_0_1')).some((words) => words.includes('while it uses your keys or payments (PAY_0_1@bisq.eth)')), kind.type).toBe(true)
  })

  it('is allowed beside nothing that can send data out: the wallet\'s code alone, with reads, or no keys at all', () => {
    expect(refusedFor(quiet('ETH_0_1_PLAN'))).toEqual([])
    expect(refusedFor(quiet('ETH_0_1_PLAN', 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1'))).toEqual([])
    expect(refusedFor(quiet('IPFS_0_1', 'ETH_NET_0_1'))).toEqual([])
    expect(refusedFor(quiet('SIGN_0_1@bisq.eth', 'PAY_0_1@bisq.eth'))).toEqual([])
  })
})

describe('a logic integration that holds neither', () => {
  it('may use a code that writes, and the prompt names it', () => {
    const payment = withUses({ type: 'payment', id: 'p', name: 'P', legs: ['swap:ETH>USDC'] }, 'BTC_NET_0_1', 'IPFS_0_1')
    expect(codesOf(payment)).toEqual([])
  })
})

describe('integrations that act as a site does', () => {
  it('may use any code, since the person is asked as for a site', () => {
    const search = withUses({ type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' }, 'NAMES_0_1', 'IPFS_0_1', 'XMR_0_1@bisq.eth')
    expect(checkDeclaration(search, CTX)).toEqual([])
  })
})
