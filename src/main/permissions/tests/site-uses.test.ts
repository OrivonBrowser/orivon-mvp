import { describe, expect, it } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { MAX_DAILY_BUDGET, MIN_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import type { BudgetRow } from '../../standards/budget-rows.js'
import { bringsRows, carriedIds, chosenRowsFor, codeUseRows, foldUseRows, switchedOffUses, useFactsOf } from '../site-uses.js'
import type { CodeUseRow } from '../site-uses.js'

const SITE = 'https://bisq.eth'
const provider = (id: string, codes: readonly string[], name = id, where = 'this computer'): CodeProvider => ({ id, name, where, codes, call: async () => null })
const grant = (code: string, group: string, duration: CodeGrant['duration'] = 'remembered', grantedAt = 1): CodeGrant => ({ principal: SITE, code, group, grantedAt, duration, askedAtInstall: false })

function servicesFor (codes: readonly string[]) {
  const service = createStandardsService()
  service.providers.add(provider('ipfs', codes, "Orivon's IPFS node"))
  return service
}

function services () {
  const service = createStandardsService()
  service.providers.add(provider('light', ['ETH_NET_0_1'], 'Helios'))
  service.providers.add(provider('ipfs', ['IPFS_0_1'], "Orivon's IPFS node"))
  return service
}

describe('codeUseRows', () => {
  it('has a row for each group a site holds: the module and group in words, the code, who answers it and how long it lasts', () => {
    const rows = codeUseRows([grant('ETH_NET_0_1', 'read'), grant('IPFS_0_1', 'store', 'this-time')], useFactsOf(services()))
    expect(rows).toEqual([
      { code: 'ETH_NET_0_1', group: 'read', icon: 'code-network', words: 'Ethereum network (read)', detail: 'Read the Ethereum blockchain: balances, transactions and contract data', learns: 'the addresses, contracts and blocks the site asks about', risk: 'low', tag: 'ETH_NET_0_1', provider: 'Helios (this computer)', duration: 'remembered', on: true },
      { code: 'IPFS_0_1', group: 'store', icon: 'code-storage', words: 'IPFS (store)', detail: 'Keep files on this computer through IPFS', learns: "the files the site adds and the content ids it keeps, held in that site's own space on this computer and never announced to peers", risk: 'medium', tag: 'IPFS_0_1', provider: "Orivon's IPFS node (this computer)", duration: 'this-time', on: true }
    ])
  })

  it('marks the rows of a code whose standard the person switched off, and no other, by the code a site asked with', () => {
    const rows = codeUseRows([grant('ETH_NET_0_1', 'read'), grant('IPFS_0_1', 'store')], useFactsOf(services()), () => undefined, () => undefined, (code) => code === 'ETH_NET_0_1')
    expect(rows.map((row) => [row.code, row.standardOff])).toEqual([['ETH_NET_0_1', true], ['IPFS_0_1', undefined]])
    expect(rows[0]).toMatchObject({ on: true })
    expect(Object.hasOwn(rows[1] ?? {}, 'standardOff')).toBe(false)
  })

  it('carries the level the question draws each group at, raised to its section\'s floor: a group that signs for an Account is high', () => {
    const rows = codeUseRows([grant('ETH_0_1', 'sign'), grant('ETH_NET_0_1', 'read'), grant('IPFS_0_1', 'store')], useFactsOf(services()))
    expect(rows.map((row) => `${row.code} ${row.group} ${row.risk}`)).toEqual(['ETH_0_1 sign high', 'ETH_NET_0_1 read low', 'IPFS_0_1 store medium'])
  })

  it('adds the source that served the site\'s last call to the provider, when one was noted', () => {
    const service = services()
    service.served.note(SITE, 'ETH_NET_0_1', 'read', 'Arweave example')
    const rows = codeUseRows([grant('ETH_NET_0_1', 'read'), grant('IPFS_0_1', 'store')], useFactsOf(service), (code, group) => service.served.of(SITE, code, group))
    expect(rows.map((row) => row.provider)).toEqual(['Helios (this computer), last answered by Arweave example', "Orivon's IPFS node (this computer)"])
    expect(service.served.of('https://other.example', 'ETH_NET_0_1', 'read')).toBeUndefined()
  })

  it('says so when nothing answers a group yet, and names the provider the person ordered first', () => {
    const service = services()
    service.providers.add(provider('mine', ['ETH_NET_0_1'], 'My node', 'a hosted service'))
    service.providers.order('ETH_NET_0_1', ['mine'])
    const rows = codeUseRows([grant('ETH_NET_0_1', 'read'), grant('BTC_NET_0_1', 'read')], useFactsOf(service))
    expect(rows.map((row) => row.provider)).toEqual(['No provider yet', 'My node (a hosted service)'])
  })

  it('names the provider the router gives the site alone, such as the integration it runs for itself, and no provider to any other site', () => {
    const service = createStandardsService()
    const own = provider('own', ['ETH_NET_0_1'], 'Acme node', 'a hidden page of bisq.eth')
    service.providers.govern({ providersFor: (_code, caller) => caller === SITE ? [own] : [], coreFor: () => [] })
    const rows = (origin?: string) => codeUseRows([grant('ETH_NET_0_1', 'read')], useFactsOf(service, origin)).map((row) => row.provider)
    expect(rows(SITE)).toEqual(['Acme node (a hidden page of bisq.eth)'])
    expect(rows('https://other.example')).toEqual(['No provider yet'])
    expect(rows()).toEqual(['No provider yet'])
  })

  it('lists a code or group this browser no longer describes, so it can still be switched off', () => {
    const rows = codeUseRows([grant('XMR_0_1', 'send'), grant('ETH_NET_0_1', 'gone')], useFactsOf(services()))
    expect(rows).toEqual([
      { code: 'ETH_NET_0_1', group: 'gone', icon: 'code-network', words: 'A standard this browser does not describe', risk: 'medium', tag: 'ETH_NET_0_1', provider: 'No provider yet', duration: 'remembered', on: true },
      { code: 'XMR_0_1', group: 'send', icon: 'code-network', words: 'A standard this browser does not describe', risk: 'medium', tag: 'XMR_0_1', provider: 'No provider yet', duration: 'remembered', on: true }
    ])
  })

  it('names a profile by the module that defines it, and sorts by code and then group whatever order they were granted in', () => {
    const rows = codeUseRows([grant('IPFS_0_1', 'store'), grant('ETH_NET_0_1_READONLY', 'read'), grant('IPFS_0_1', 'read'), grant('ETH_NET_0_1', 'broadcast')], useFactsOf(services()))
    expect(rows.map((row) => `${row.code} ${row.group}`)).toEqual(['ETH_NET_0_1 broadcast', 'ETH_NET_0_1_READONLY read', 'IPFS_0_1 read', 'IPFS_0_1 store'])
    expect(rows[1]?.words).toBe('Ethereum network (read)')
  })

  it('is empty for a site that holds nothing', () => {
    expect(codeUseRows([], useFactsOf(services()))).toEqual([])
  })
})

describe('codeUseRows -- the day\'s use of a metered group', () => {
  const BUDGET: BudgetRow = { code: 'IPFS_0_1', group: 'store', words: 'IPFS (store)', unit: 'bytes', budget: 1000, used: 250, refused: 0, usage: '250 of 1,000 bytes used today', after: 'bytes a day', min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET }

  it('carries the budget the lookup gives for the code and group of a row, and none on a row the lookup knows nothing of', () => {
    const asked: string[] = []
    const rows = codeUseRows([grant('ETH_NET_0_1', 'read'), grant('IPFS_0_1', 'store')], useFactsOf(services()), () => undefined, (code, group) => {
      asked.push(`${code} ${group}`)
      return code === 'IPFS_0_1' && group === 'store' ? BUDGET : undefined
    })
    expect(asked.sort()).toEqual(['ETH_NET_0_1 read', 'IPFS_0_1 store'])
    expect(rows.map((row) => row.budget)).toEqual([undefined, BUDGET])
    expect(rows[0]).not.toHaveProperty('budget')
  })

  it('carries it on a row of a group this browser no longer describes too, since the lookup is the broker\'s', () => {
    const rows = codeUseRows([grant('IPFS_0_1', 'gone')], useFactsOf(services()), () => undefined, () => BUDGET)
    expect(rows[0]?.budget).toBe(BUDGET)
  })

  it('has no budget on any row when no lookup is given', () => {
    expect(codeUseRows([grant('IPFS_0_1', 'store')], useFactsOf(services())).some((row) => 'budget' in row)).toBe(false)
  })
})

describe('foldUseRows', () => {
  const VERSIONS = ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']
  const holding = (codes = VERSIONS) => servicesFor(codes)
  const rowsOf = (grants: readonly CodeGrant[], service = holding(), standardOff?: (code: string) => boolean) => codeUseRows(grants, useFactsOf(service), () => undefined, () => undefined, standardOff)
  const READ = [grant('IPFS_0_1', 'read'), grant('IPFS_0_2', 'read'), grant('IPFS_0_3', 'read')]
  const BUDGET: BudgetRow = { code: 'IPFS_0_1', group: 'read', words: 'IPFS (read)', unit: 'requests', budget: 1000, used: 250, refused: 0, usage: '250 of 1,000 requests used today', after: 'requests a day', min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET }

  it('joins the groups of several versions that say the same into one row that names every code it covers and tells each distinct line of what they learn', () => {
    const [folded, ...rest] = foldUseRows(rowsOf(READ))
    expect(rest).toEqual([])
    expect(folded).toMatchObject({ code: 'IPFS_0_1', group: 'read', words: 'IPFS (read)', tag: 'IPFS_0_1 +2', provider: "Orivon's IPFS node (this computer)", on: true, duration: 'remembered', risk: 'low' })
    expect(folded?.also).toEqual([{ code: 'IPFS_0_2', group: 'read' }, { code: 'IPFS_0_3', group: 'read' }])
    expect(folded?.detail).toBe([
      'Covers IPFS_0_1, IPFS_0_2, IPFS_0_3',
      'Read files from IPFS',
      'What it learns: the content ids and paths the site asks for; peers can see which content is fetched',
      'What it learns: the content ids, IPNS names and paths the site asks for, the signed records of names and who provides a content id; peers can see which content is fetched and which names are looked up'
    ].join('\n'))
    expect(folded).not.toHaveProperty('learns')
  })

  it('leaves a row that no other repeats exactly as it was', () => {
    const rows = rowsOf([grant('IPFS_0_1', 'read'), grant('IPFS_0_1', 'store'), grant('IPFS_0_2', 'read')])
    const folded = foldUseRows(rows)
    expect(folded.map((row) => [row.code, row.group, row.tag])).toEqual([['IPFS_0_1', 'read', 'IPFS_0_1 +1'], ['IPFS_0_1', 'store', 'IPFS_0_1']])
    expect(folded[1]).toEqual(rows.find((row) => row.group === 'store'))
  })

  it('shows the folded row at the highest level of its parts', () => {
    const [read] = rowsOf(READ)
    const raised = (row: CodeUseRow): CodeUseRow => row.code === 'IPFS_0_2' ? { ...row, risk: 'high' } : row
    expect(foldUseRows(rowsOf(READ).map(raised))[0]?.risk).toBe('high')
    expect(read?.risk).toBe('low')
  })

  it('keeps the groups of one code apart, and the order of the codes in the row', () => {
    const twins = rowsOf([grant('IPFS_0_1', 'read'), grant('IPFS_0_1', 'store')]).map((row): CodeUseRow => ({ ...row, words: 'IPFS', detail: 'Same', provider: 'Same', learns: 'x' }))
    expect(foldUseRows(twins)).toHaveLength(2)
    const reversed = foldUseRows(rowsOf([grant('IPFS_0_3', 'read'), grant('IPFS_0_1', 'read')]))
    expect(reversed.map((row) => [row.code, row.tag])).toEqual([['IPFS_0_1', 'IPFS_0_1 +1']])
  })

  it('never folds a group given only this time with one kept, a standard switched off with one that is on, or a row with a limit of its own', () => {
    const once = foldUseRows(rowsOf([grant('IPFS_0_1', 'read'), grant('IPFS_0_2', 'read', 'this-time'), grant('IPFS_0_3', 'read')]))
    expect(once.map((row) => [row.code, row.tag])).toEqual([['IPFS_0_1', 'IPFS_0_1 +1'], ['IPFS_0_2', 'IPFS_0_2']])
    expect(once[0]?.also).toEqual([{ code: 'IPFS_0_3', group: 'read' }])
    const off = foldUseRows(rowsOf(READ, holding(), (code) => code === 'IPFS_0_2'))
    expect(off.map((row) => [row.code, row.standardOff])).toEqual([['IPFS_0_1', undefined], ['IPFS_0_2', true]])
    const metered = foldUseRows(rowsOf(READ).map((row): CodeUseRow => ({ ...row, budget: BUDGET })))
    expect(metered).toHaveLength(3)
  })

  it('never folds the row of a group or code this browser does not describe', () => {
    const rows = rowsOf([grant('XMR_0_1', 'send'), grant('XMR_0_2', 'send'), grant('IPFS_0_1', 'gone'), grant('IPFS_0_2', 'gone')])
    expect(foldUseRows(rows)).toHaveLength(4)
  })

  it('keeps apart rows that show another icon, other words or another answerer', () => {
    const service = createStandardsService()
    service.providers.add(provider('first', ['IPFS_0_1'], 'First node'))
    service.providers.add(provider('second', ['IPFS_0_2'], 'Second node'))
    expect(foldUseRows(rowsOf([grant('IPFS_0_1', 'read'), grant('IPFS_0_2', 'read')], service))).toHaveLength(2)
    expect(foldUseRows(rowsOf([grant('ETH_NET_0_1', 'read'), grant('IPFS_0_1', 'read')]))).toHaveLength(2)
  })
})

describe('switchedOffUses', () => {
  const row = (code: string, group: string): CodeUseRow => codeUseRows([grant(code, group)], useFactsOf(services()))[0] as CodeUseRow

  it('keeps a row the person switched off in the list, off, until it is on again', () => {
    const off = switchedOffUses()
    const eth = row('ETH_NET_0_1', 'read')
    const ipfs = row('IPFS_0_1', 'read')
    off.off(eth)
    expect(off.has('ETH_NET_0_1', 'read')).toBe(true)
    expect(off.merge([ipfs])).toEqual([{ ...eth, on: false }, ipfs])
    off.on('ETH_NET_0_1', 'read')
    expect(off.merge([ipfs])).toEqual([ipfs])
  })

  it('keeps no budget on a row it holds, since nothing counts against a grant that was taken back', () => {
    const off = switchedOffUses()
    const metered: CodeUseRow = { ...row('IPFS_0_1', 'store'), budget: { code: 'IPFS_0_1', group: 'store', words: 'IPFS (store)', unit: 'bytes', budget: 1000, used: 250, refused: 0, usage: '250 of 1,000 bytes used today', after: 'bytes a day', min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET } }
    off.off(metered)
    const [held] = off.merge([])
    expect(held).toMatchObject({ code: 'IPFS_0_1', group: 'store', on: false })
    expect(held).not.toHaveProperty('budget')
  })

  it('forgets a row the site was granted again meanwhile, and draws it on from the grant', () => {
    const off = switchedOffUses()
    const eth = row('ETH_NET_0_1', 'read')
    off.off(eth)
    const granted = { ...eth, duration: 'this-time' as const }
    expect(off.merge([granted])).toEqual([granted])
    expect(off.has('ETH_NET_0_1', 'read')).toBe(false)
  })

  it('remembers a folded row whole: any group it covered finds it, and a grant of any one of them returns the rest to the grant', () => {
    const off = switchedOffUses()
    const [folded] = foldUseRows(codeUseRows([grant('IPFS_0_1', 'read'), grant('IPFS_0_2', 'read'), grant('IPFS_0_3', 'read')], useFactsOf(servicesFor(['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']))))
    expect(folded?.also).toHaveLength(2)
    off.off(folded as CodeUseRow)
    expect(['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3'].map((code) => off.has(code, 'read'))).toEqual([true, true, true])
    expect(off.covering('IPFS_0_3', 'read')).toMatchObject({ code: 'IPFS_0_1', on: false, tag: 'IPFS_0_1 +2' })
    expect(off.merge([]).map((entry) => `${entry.code} ${String(entry.on)}`)).toEqual(['IPFS_0_1 false'])
    const again = row('IPFS_0_2', 'read')
    expect(off.merge([again])).toEqual([again])
    expect(off.has('IPFS_0_1', 'read')).toBe(false)
    off.off(folded as CodeUseRow)
    off.on('IPFS_0_2', 'read')
    expect(off.merge([])).toEqual([])
  })

  it('sorts the rows it holds among the granted ones', () => {
    const off = switchedOffUses()
    off.off(row('IPFS_0_1', 'read'))
    expect(off.merge([row('ETH_NET_0_1', 'read'), row('IPFS_0_1', 'store')]).map((entry) => `${entry.code} ${entry.group} ${String(entry.on)}`)).toEqual(['ETH_NET_0_1 read true', 'IPFS_0_1 read false', 'IPFS_0_1 store true'])
  })
})

describe('chosenRowsFor', () => {
  const tunnels = [{ key: 'nym', name: 'Nym' }, { key: 'socks5', name: 'Your proxy' }]
  it('names the tunnel a site goes through, and that it is the browser default when the site has no choice of its own', () => {
    expect(chosenRowsFor({ tunnels, via: 'nym', following: true }, false)).toEqual([{ id: 'tunnel', label: 'Tunnel', value: 'Nym (browser default)', page: 'tunnels' }])
    expect(chosenRowsFor({ tunnels, via: 'nym', following: false }, false)[0]?.value).toBe('Nym')
    expect(chosenRowsFor({ tunnels, via: 'socks5', following: false }, false)[0]?.value).toBe('Your proxy')
    expect(chosenRowsFor({ tunnels, via: null, following: true }, false)[0]?.value).toBe('None (browser default)')
    expect(chosenRowsFor({ tunnels, via: null, following: false }, false)[0]?.value).toBe('None')
  })

  it('says a page opened through an app\'s tunnel, or a private window held to Nym, does not choose', () => {
    expect(chosenRowsFor({ tunnels, via: 'nym', following: false, fixed: 'temporary' }, false)[0]?.value).toBe('Nym (set by the app that opened it)')
    expect(chosenRowsFor({ tunnels, via: 'socks5', following: false, fixed: 'opened' }, false)[0]?.value).toBe('Your proxy (set by the app that opened it)')
    expect(chosenRowsFor({ tunnels, via: 'nym', following: true }, true)[0]?.value).toBe('Nym (this private window)')
  })

  it('has no row for a page that has no tunnel to choose', () => {
    expect(chosenRowsFor(undefined, false)).toEqual([])
  })
})

describe('bringsRows', () => {
  const ORIGIN = 'https://bisq.eth'
  const score = { type: 'web3-score', id: 'score', name: 'Site score', address: 'scoreprov.eth' } as const
  const search = { type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s' } as const

  it('lists each declaration the browser does not have, with its type in words, in the manifest\'s order', () => {
    expect(bringsRows(ORIGIN, [score, search], new Set(), true)).toEqual([
      { id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: true },
      { id: 'search', name: 'Site search', typeWords: 'search', addable: true }
    ])
  })

  it('names the first code of a declaration the site lets run for itself, and only of such a declaration', () => {
    const price = { type: 'network-node', id: 'price', name: 'Price feed', codes: ['BTC_PRICE_0_1', 'BTC_NET_0_1'], entry: 'node.html', onTheFly: true } as const
    const plain = { ...price, id: 'plain', name: 'Plain node', onTheFly: false } as const
    expect(bringsRows(ORIGIN, [price, plain], new Set(), false)).toEqual([
      { id: 'price', name: 'Price feed', typeWords: 'network node', addable: false, onTheFly: { code: 'BTC_PRICE_0_1' } },
      { id: 'plain', name: 'Plain node', typeWords: 'network node', addable: false }
    ])
  })

  it('names the account the site let its own integration use, only on a row that runs for the site alone', () => {
    const token = { type: 'crypto', id: 'token', name: 'TOKEN support', codes: ['TOKEN_0_1@bisq.eth'], entry: 'token.html', onTheFly: true } as const
    const plain = { ...token, id: 'plain', onTheFly: false } as const
    const accountOf = (id: string): string | undefined => id === 'token' || id === 'plain' ? 'Main account' : undefined
    expect(bringsRows(ORIGIN, [token, plain], new Set(), true, undefined, accountOf)).toEqual([
      { id: 'token', name: 'TOKEN support', typeWords: 'crypto', addable: true, onTheFly: { code: 'TOKEN_0_1@bisq.eth', account: 'Main account' } },
      { id: 'plain', name: 'TOKEN support', typeWords: 'crypto', addable: true }
    ])
  })

  it('carries the words of a record this version cannot read that holds an integration, on that row alone', () => {
    const token = { type: 'crypto', id: 'token', name: 'TOKEN support', codes: ['TOKEN_0_1@bisq.eth'], entry: 'token.html', onTheFly: true } as const
    const heldOf = (id: string): string | undefined => id === 'token' ? 'A record holds it.' : undefined
    expect(bringsRows(ORIGIN, [token, score], new Set(), true, undefined, undefined, heldOf)).toEqual([
      { id: 'token', name: 'TOKEN support', typeWords: 'crypto', addable: true, held: 'A record holds it.', onTheFly: { code: 'TOKEN_0_1@bisq.eth' } },
      { id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: true }
    ])
  })

  it('does not carry them on a row the site does not run on the fly, whatever the receiver says: the words are about the site running it', () => {
    const everything = (): string => 'A record holds it.'
    expect(bringsRows(ORIGIN, [score, search], new Set(), true, undefined, undefined, everything).some((row) => row.held !== undefined)).toBe(false)
  })

  it('marks as added what is installed from this site already, keeping its place and none of the words of a row that runs on the fly, and not what another site installed under the same id', () => {
    expect(bringsRows(ORIGIN, [score, search], new Set([`${ORIGIN}#score`]), true)).toEqual([
      { id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: false, added: true },
      { id: 'search', name: 'Site search', typeWords: 'search', addable: true }
    ])
    expect(bringsRows(ORIGIN, [score], new Set(['https://other.example#score']), true)).toEqual([{ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: true }])
    const price = { type: 'network-node', id: 'price', name: 'Price feed', codes: ['BTC_PRICE_0_1'], entry: 'node.html', onTheFly: true } as const
    expect(bringsRows(ORIGIN, [price], new Set([`${ORIGIN}#price`]), true, undefined, () => 'Main account', () => 'A record holds it.')).toEqual([{ id: 'price', name: 'Price feed', typeWords: 'network node', addable: false, added: true }])
  })

  it('marks an added row the same in a private window, where the rows that are not added cannot be', () => {
    expect(bringsRows(ORIGIN, [score, search], new Set([`${ORIGIN}#score`]), false).map((row) => [row.id, row.addable, row.added])).toEqual([['score', false, true], ['search', false, undefined]])
  })

  it('offers no link handler under the id Orivon keeps for the row of a chosen app, which an install skips, and whatever row has that id', () => {
    const handler = { type: 'link-scheme', id: 'links-magnet', name: 'Magnets', schemes: ['magnet'] } as const
    const other = { type: 'link-scheme', id: 'magnets', name: 'Magnets', schemes: ['magnet'] } as const
    expect(bringsRows(ORIGIN, [handler, other, score], new Set(), true).map((row) => row.id)).toEqual(['magnets', 'score'])
    expect(bringsRows(ORIGIN, [handler], new Set([`${ORIGIN}#links-magnet`]), true)).toEqual([])
    expect(bringsRows(ORIGIN, [{ ...score, id: 'links-score' }], new Set(), true).map((row) => row.id)).toEqual(['links-score'])
  })

  it('offers an extension, with its type in words, as added once an installed extension came from the declaration', () => {
    const blocker = { type: 'extension', id: 'blocker', name: 'Blocker', crx: 'blocker.crx', hash: 'a'.repeat(64) } as const
    expect(bringsRows(ORIGIN, [blocker], new Set(), true)).toEqual([{ id: 'blocker', name: 'Blocker', typeWords: 'extension', addable: true }])
    const sources = [{ kind: 'site', origin: ORIGIN, declarationId: 'blocker', crxPath: 'blocker.crx', hash: 'a'.repeat(64) }, { kind: 'site', origin: 'https://other.example', declarationId: 'blocker', crxPath: 'b.crx', hash: 'b'.repeat(64) }, { kind: 'store', storeId: 'x' }] as const
    expect(carriedIds(ORIGIN, sources)).toEqual([`${ORIGIN}#blocker`])
    expect(bringsRows(ORIGIN, [blocker], new Set(carriedIds(ORIGIN, sources)), true)).toEqual([{ id: 'blocker', name: 'Blocker', typeWords: 'extension', addable: false, added: true }])
  })

  it('lists a declaration once, and nothing for a manifest that declares none', () => {
    expect(bringsRows(ORIGIN, [score, score], new Set(), true)).toHaveLength(1)
    expect(bringsRows(ORIGIN, undefined, new Set(), true)).toEqual([])
    expect(bringsRows(ORIGIN, [], new Set(), true)).toEqual([])
  })

  it('lists the rows of a private window, and marks them not addable', () => {
    expect(bringsRows(ORIGIN, [score], new Set(), false)).toEqual([{ id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: false }])
  })

  describe('widgets', () => {
    const weather = { id: 'weather', name: 'Weather', entry: 'weather.html' }
    const clock = { id: 'clock', name: 'Clock', entry: 'clock.html' }

    it('follow the integrations, each as a Widget row under the id widget:<id>', () => {
      expect(bringsRows(ORIGIN, [score], new Set(), true, [weather, clock])).toEqual([
        { id: 'score', name: 'Site score', typeWords: 'Web3 Score', addable: true },
        { id: 'widget:weather', name: 'Weather', typeWords: 'Widget', addable: true, widget: true },
        { id: 'widget:clock', name: 'Clock', typeWords: 'Widget', addable: true, widget: true }
      ])
      expect(bringsRows(ORIGIN, undefined, new Set(), true, [weather]).map((row) => row.id)).toEqual(['widget:weather'])
    })

    it('mark as added the one that is added from this site, and not the one another site added', () => {
      expect(bringsRows(ORIGIN, undefined, new Set([`${ORIGIN}#widget:weather`]), true, [weather, clock])).toEqual([
        { id: 'widget:weather', name: 'Weather', typeWords: 'Widget', addable: false, added: true, widget: true },
        { id: 'widget:clock', name: 'Clock', typeWords: 'Widget', addable: true, widget: true }
      ])
      expect(bringsRows(ORIGIN, undefined, new Set(['https://other.example#widget:weather']), true, [weather]).map((row) => row.id)).toEqual(['widget:weather'])
    })

    it('are listed once, and not addable in a private window', () => {
      expect(bringsRows(ORIGIN, undefined, new Set(), false, [weather, weather])).toEqual([{ id: 'widget:weather', name: 'Weather', typeWords: 'Widget', addable: false, widget: true }])
    })
  })
})
