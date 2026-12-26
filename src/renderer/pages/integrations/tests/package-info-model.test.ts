import { describe, expect, it } from 'vitest'
import { INDEX } from '../registry.js'
import { typeFacts } from '../index-model.js'
import { groupsOf, grantsOf, integrationCountWords, levelWords, linesOf, MAX_VALUES, NOT_INSTALLED, orvintLinkOf, plainLink, providedOf } from '../package-info-model.js'
import { originWords } from '../package-model.js'
import type { DetailGrant, EntryDetail, IntegrationType, PackageCard, PackageMember } from '../types.js'

const member = (type: IntegrationType, name: string, extra: Partial<PackageMember> = {}): PackageMember => ({ type, name, ...extra })
const card = (name: string, title: string, members: readonly PackageMember[], extra: Partial<PackageCard> = {}): PackageCard =>
  ({ name, title, builtIn: name.startsWith('orivon.'), verified: false, members, hasGui: false, ...extra })
const grant = (id: string, extra: Partial<DetailGrant> = {}): DetailGrant => ({ id, words: `Words of ${id}`, icon: 'code-network', risk: 0, optional: false, on: true, ...extra })
const detail = (id: string, grants: readonly DetailGrant[] = [], provides: EntryDetail['provides'] = []): EntryDetail => ({ id, grants, provides } as unknown as EntryDetail)
const ICON = 'data:image/png;base64,AAAA'

const TYPES = typeFacts(INDEX)

describe('where a package comes from', () => {
  it('says "Built in" for the browser\'s own and "From" the site for an installed one', () => {
    expect(originWords({ builtIn: true })).toBe('Built in')
    expect(originWords({ builtIn: false, site: 'prices.example', origin: 'https://prices.example' })).toBe('From prices.example')
  })
})

describe('the integrations of a package, by type', () => {
  const ipfs = card('orivon.ipfs', 'IPFS', [
    member('network-node', 'IPFS node', { entry: 'node', mark: 'ipfs' }),
    member('data-gathering', 'IPFS gateways', { entry: 'gate', mark: 'ipfs' }),
    member('data-gathering', 'IPFS node', { entry: 'load', mark: 'ipfs' }),
    member('protocol', 'ipfs:// and ipns://', { alwaysOn: true, mark: 'ipfs' })
  ], { mark: 'ipfs' })
  const details = new Map<string, EntryDetail>([['node', detail('node', [], [{ label: 'Codes', values: ['IPFS_0_1', 'IPFS_0_2'] }])]])

  it('makes one group for each type in the members\' order, named as the registry names the type, with a link to the type\'s place', () => {
    const groups = groupsOf(ipfs, {}, TYPES, details)
    expect(groups.map((group) => [group.type, group.label, group.members.length])).toEqual([['network-node', 'Nodes', 1], ['data-gathering', 'Loading', 2], ['protocol', 'Protocols', 1]])
    expect(groups.map((group) => group.place)).toEqual(['/integrations/type/network-node', '/integrations/loading', '/integrations/type/protocol'])
    expect(groups.map((group) => group.linkWords)).toEqual(['Open Nodes', 'Open Loading', 'Open Protocols'])
  })

  it('opens an integration\'s own page from its row, and a protocol the browser always serves opens nothing and reads "always on"', () => {
    const [nodes, , protocols] = groupsOf(ipfs, {}, TYPES, details)
    expect(nodes?.members[0]).toMatchObject({ name: 'IPFS node', entryPath: '/integrations/entry/node', alwaysOn: false, detail: 'IPFS_0_1, IPFS_0_2' })
    const always = protocols?.members[0]
    expect(always).toMatchObject({ name: 'ipfs:// and ipns://', alwaysOn: true })
    expect(always?.entryPath).toBeUndefined()
  })

  it('carries each integration\'s registry id and its own Web3 mark, and neither for a protocol the browser always serves', () => {
    const marked = card('orivon.ipfs', 'IPFS', [
      member('network-node', 'IPFS node', { entry: 'node', levelMark: { level: 4, by: 'Attila' } }),
      member('network-node', 'Other node', { entry: 'other' }),
      member('protocol', 'ipfs:// and ipns://', { alwaysOn: true, levelMark: { level: 4, by: 'Attila' } })
    ])
    const [nodes, protocols] = groupsOf(marked, {}, TYPES, new Map())
    expect(nodes?.members.map((each) => [each.entry, each.levelMark])).toEqual([['node', { level: 4, by: 'Attila' }], ['other', undefined]])
    expect(nodes?.members[1]).not.toHaveProperty('levelMark')
    expect(protocols?.members[0]).not.toHaveProperty('entry')
    expect(protocols?.members[0]).not.toHaveProperty('levelMark')
  })

  it('encodes an id that is not plain in the page\'s address', () => {
    const installed = card('com.example.a', 'A', [member('search', 'Finder', { entry: 'https://a.example#finder/1' })])
    expect(groupsOf(installed, {}, TYPES, new Map())[0]?.members[0]?.entryPath).toBe(`/integrations/entry/${encodeURIComponent('https://a.example#finder/1')}`)
  })

  it('draws an integration\'s own mark, else its icon, else the package\'s', () => {
    const installed = card('com.example.a', 'Alpha', [member('search', 'One', { entry: 'x#1' }), member('search', 'Two', { entry: 'x#2' })])
    const other = 'data:image/png;base64,BBBB'
    const marks = (icons: Record<string, string>): unknown[] => groupsOf(installed, icons, TYPES, new Map())[0]?.members.map((each) => each.mark) ?? []
    expect(marks({ 'x#1': ICON, 'x#2': other })).toEqual([{ name: 'Alpha', src: ICON }, { name: 'Alpha', src: other }])
    expect(marks({ 'x#1': ICON })).toEqual([{ name: 'Alpha', src: ICON }, { name: 'Alpha', src: ICON }])
    expect(marks({})).toEqual([{ name: 'Alpha' }, { name: 'Alpha' }])
    expect(groupsOf(ipfs, {}, TYPES, details)[0]?.members[0]?.mark.src).toMatch(/ipfs/)
  })

  it('names a type the page does not list by its own id and links nowhere', () => {
    const odd = card('com.example.a', 'A', [member('standard', 'Codes', { entry: 's' })])
    const lone = new Map([...TYPES].filter(([type]) => type !== 'standard'))
    expect(groupsOf(odd, {}, lone, new Map())[0]).toMatchObject({ label: 'standard' })
    expect(groupsOf(odd, {}, lone, new Map())[0]?.place).toBeUndefined()
  })

  it('has no group for a package with no members', () => {
    expect(groupsOf(card('com.example.a', 'A', []), {}, TYPES, new Map())).toEqual([])
  })
})

describe('the grants of a package', () => {
  it('lists each grant once, in the order it first appears, whichever integration holds it', () => {
    const lines = grantsOf([
      detail('a', [grant('network'), grant('files', { optional: true, on: true })]),
      detail('b', [grant('files', { optional: true, on: true }), grant('background', { optional: true, on: false })])
    ])
    expect(lines.map((line) => line.id)).toEqual(['network', 'files', 'background'])
  })

  it('draws a line for each wording of a grant, so a wider one is never hidden behind the first', () => {
    const lines = grantsOf([
      detail('a', [grant('capability:net', { words: 'Reaches one.example' })]),
      detail('b', [grant('capability:net', { words: 'Reaches any host' })]),
      detail('c', [grant('capability:net', { words: 'Reaches one.example' })]),
      detail('d', [grant('capability:net', { words: 'Reaches one.example', detail: 'on any port' })])
    ])
    expect(lines.map((line) => [line.words, line.detail])).toEqual([['Reaches one.example', undefined], ['Reaches any host', undefined], ['Reaches one.example', 'on any port']])
  })

  it('says Required when any integration cannot do without the grant, else On, Off, or On for some', () => {
    const state = (...held: DetailGrant[][]): string | undefined => grantsOf(held.map((grants, at) => detail(`d${String(at)}`, grants)))[0]?.state
    expect(state([grant('g')], [grant('g', { optional: true, on: false })])).toBe('Required')
    expect(state([grant('g', { optional: true, on: true })], [grant('g', { optional: true, on: true })])).toBe('On')
    expect(state([grant('g', { optional: true, on: false })], [grant('g', { optional: true, on: false })])).toBe('Off')
    expect(state([grant('g', { optional: true, on: true })], [grant('g', { optional: true, on: false })])).toBe('On for some')
  })

  it('says Off, never Required, of a grant that is gone and may be given back', () => {
    expect(grantsOf([detail('a', [grant('g', { on: false, allow: true })])])[0]?.state).toBe('Off')
  })

  it('keeps the words, the detail and the icon of the grant, and draws an icon this build does not know as the network\'s', () => {
    const [line] = grantsOf([detail('a', [grant('g', { words: 'Reads prices', detail: 'Once a minute', icon: 'grant-names' })])])
    expect(line).toMatchObject({ words: 'Reads prices', detail: 'Once a minute', icon: 'grant-names' })
    expect(grantsOf([detail('a', [grant('g', { icon: 'nothing-like-it' as never })])])[0]?.icon).toBe('code-network')
  })

  it('is empty for integrations that hold none', () => {
    expect(grantsOf([])).toEqual([])
    expect(grantsOf([detail('a')])).toEqual([])
  })
})

describe('what a package provides', () => {
  it('joins the values of each kind over the integrations, once each', () => {
    const lines = providedOf([
      detail('a', [], [{ label: 'Codes', values: ['A_0_1', 'B_0_1'] }]),
      detail('b', [], [{ label: 'Codes', values: ['B_0_1', 'C_0_1'] }, { label: 'Address schemes', values: ['web3://'] }])
    ])
    expect(lines).toEqual([{ label: 'Codes', values: ['A_0_1', 'B_0_1', 'C_0_1'], more: 0 }, { label: 'Address schemes', values: ['web3://'], more: 0 }])
  })

  it('lists the first values of a long kind and counts the rest', () => {
    const many = Array.from({ length: MAX_VALUES + 5 }, (_, at) => `CODE_${String(at)}`)
    const [line] = providedOf([detail('a', [], [{ label: 'Codes', values: many }])])
    expect(line?.values).toHaveLength(MAX_VALUES)
    expect(line?.more).toBe(5)
  })
})

describe('the words of the page', () => {
  it('says the Web3 Score of the site that offers a package, and who judged it', () => {
    expect(levelWords({ level: 3, by: 'Attila' })).toEqual({ level: 'Web3 Score L3', by: 'Attila' })
  })

  it('counts integrations', () => {
    expect(integrationCountWords(1)).toBe('1 integration')
    expect(integrationCountWords(4)).toBe('4 integrations')
  })

  it('writes the link a site gives to open a package\'s page', () => {
    expect(orvintLinkOf('orivon.ipfs')).toBe('orvint://GUI/orivon.ipfs')
  })

  it('says a name that is not installed, and where the catalogues offer it', () => {
    expect(NOT_INSTALLED.words('com.example.nothing')).toContain('com.example.nothing')
    expect(NOT_INSTALLED.lookFor).not.toBe('')
  })

  it('splits a description at its line breaks, drops the empty lines and keeps what a site wrote as text', () => {
    expect(linesOf('One\r\n\r\n  Two  \n<b>Three</b>')).toEqual(['One', 'Two', '<b>Three</b>'])
    expect(linesOf(undefined)).toEqual([])
    expect(linesOf('   ')).toEqual([])
  })
})

describe('the only addresses the page links to', () => {
  it('are plain https ones, shown by their host', () => {
    expect(plainLink('https://prices.example/about')).toEqual({ href: 'https://prices.example/about', host: 'prices.example' })
    expect(plainLink('https://prices.example:8443')).toEqual({ href: 'https://prices.example:8443/', host: 'prices.example:8443' })
  })

  it.each([undefined, '', 'http://prices.example', 'javascript:alert(1)', 'data:text/html,hi', 'orivon://settings', 'https://user:pass@prices.example', 'not an address', 'file:///etc/passwd'])('are never %s', (address) => {
    expect(plainLink(address)).toBeUndefined()
  })
})
