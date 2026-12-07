import { describe, expect, it } from 'vitest'
import { MAX_CHIPS, MAX_PAIRS, guiAddressOf, infoPathOf, isShippedCard, isUnpackedCard, markOf, originWords, pairsOf, providersOf, providesOf, shelfCardOf, shortTitle, tintOf } from '../package-model.js'
import type { IntegrationRow, IntegrationType, PackageCard, PackageMember } from '../types.js'

const member = (type: IntegrationType, name: string, extra: Partial<PackageMember> = {}): PackageMember => ({ type, name, ...extra })
const card = (name: string, title: string, members: readonly PackageMember[], extra: Partial<PackageCard> = {}): PackageCard =>
  ({ name, title, builtIn: name.startsWith('orivon.'), verified: false, members, hasGui: false, ...extra })
const ICON = 'data:image/png;base64,AAAA'

describe('shortTitle', () => {
  it('drops the "Orivon" or "Default" the browser\'s own packages share, and keeps a title that is only that', () => {
    expect(shortTitle('Orivon Wallet')).toBe('Wallet')
    expect(shortTitle('IPFS')).toBe('IPFS')
    expect(shortTitle('Orivon')).toBe('Orivon')
    expect(shortTitle('Orivon Components')).toBe('Components')
    expect(shortTitle('Default nodes')).toBe('Nodes')
    expect(shortTitle('Default Extensions')).toBe('Extensions')
    expect(shortTitle('Default')).toBe('Default')
  })
})

describe('tintOf', () => {
  it('gives a built-in the colour of its service, and any other name one colour it keeps', () => {
    expect(tintOf('orivon.ipfs')).toBe('#0d9488')
    expect(tintOf('com.example.prices')).toBe(tintOf('com.example.prices'))
    expect(tintOf('com.example.prices')).toMatch(/^hsl\(\d{1,3} 48% 34%\)$/)
    expect(tintOf('com.example.prices')).not.toBe(tintOf('com.example.other'))
  })

  it('has no tint for a name that only looks like a property of an object', () => {
    expect(tintOf('constructor')).toMatch(/^hsl/)
    expect(tintOf('__proto__')).toMatch(/^hsl/)
  })
})

describe('the mark of a package', () => {
  it('is the bundled mark a built-in names, else the icon of the first member that has one, else none', () => {
    expect(markOf(card('orivon.ipfs', 'IPFS', [], { mark: 'ipfs' }), {}).src).toMatch(/ipfs/)
    const installed = card('com.example.a', 'Alpha', [member('search', 'One', { entry: 'x#1' }), member('search', 'Two', { entry: 'x#2' })])
    expect(markOf(installed, { 'x#2': ICON })).toEqual({ name: 'Alpha', src: ICON })
    expect(markOf(installed, {})).toEqual({ name: 'Alpha' })
  })

  it('never draws an icon that is not what main vets: a data address of another kind is left out', () => {
    const installed = card('com.example.a', 'Alpha', [member('search', 'One', { entry: 'x#1' })])
    expect(markOf(installed, { 'x#1': 'https://evil.example/a.png' }).src).toBeUndefined()
    expect(markOf(installed, { 'x#1': 'data:text/html;base64,AAAA' }).src).toBeUndefined()
  })
})

describe('the pairs of a card', () => {
  const ipfs = card('orivon.ipfs', 'IPFS', [
    member('network-node', 'IPFS node', { mark: 'ipfs', entry: 'a' }),
    member('data-gathering', 'IPFS node', { mark: 'ipfs', entry: 'b' }),
    member('data-gathering', 'IPFS gateways', { mark: 'ipfs', entry: 'c' }),
    member('protocol', 'ipfs:// and ipns://', { mark: 'ipfs', alwaysOn: true })
  ], { mark: 'ipfs' })

  it('is one for each type and mark the members make, in their order', () => {
    expect(pairsOf(ipfs, {}).pairs.map((pair) => pair.type)).toEqual(['network-node', 'data-gathering', 'protocol'])
    expect(pairsOf(ipfs, {}).more).toBe(0)
  })

  it('tells a package of several marks from one of several types: the same type with another mark is another pair', () => {
    const wallet = card('orivon.wallet', 'Orivon Wallet', [member('account', 'Ethereum', { mark: 'ethereum' }), member('account', 'Bitcoin', { mark: 'bitcoin' }), member('account', 'Ethereum again', { mark: 'ethereum' })], { mark: 'orivon' })
    expect(pairsOf(wallet, {}).pairs.map((pair) => pair.type)).toEqual(['account', 'account'])
  })

  it('stops at the most a cover holds and counts the rest', () => {
    const many = card('com.example.many', 'Many', Array.from({ length: MAX_PAIRS + 3 }, (_, at) => member('search', `s${String(at)}`, { entry: `e#${String(at)}` })))
    const icons = Object.fromEntries(Array.from({ length: MAX_PAIRS + 3 }, (_, at) => [`e#${String(at)}`, `data:image/png;base64,A${String(at)}A=`]))
    expect(pairsOf(many, icons).pairs).toHaveLength(MAX_PAIRS)
    expect(pairsOf(many, icons).more).toBe(3)
  })

  it('gives a member with no mark of its own the package\'s', () => {
    const plain = card('com.example.a', 'Alpha', [member('search', 'One', { entry: 'x#1' }), member('protocol', 'a://', { alwaysOn: true })])
    expect(pairsOf(plain, { 'x#1': ICON }).pairs.map((pair) => pair.mark.src)).toEqual([ICON, ICON])
  })
})

describe('the words and links of a card', () => {
  it('says where a package comes from: "Built in", or the site that offers it', () => {
    expect(originWords({ builtIn: true })).toBe('Built in')
    expect(originWords({ builtIn: false, site: 'prices.example', origin: 'https://prices.example' })).toBe('From prices.example')
    expect(originWords({ builtIn: false, origin: 'https://prices.example' })).toBe('From https://prices.example')
  })

  it('says "Built in" for a package the build carries, as for one of its own table, whatever site its origin names', () => {
    expect(originWords({ builtIn: false, carried: true, site: 'ipfs.orivon.eth', origin: 'https://ipfs.orivon.eth' })).toBe('Built in')
    expect([isShippedCard({ builtIn: true }), isShippedCard({ builtIn: false, carried: true }), isShippedCard({ builtIn: false })]).toEqual([true, true, false])
  })

  it('names a folder loaded for testing by its folder, with no "From", for no site offers it', () => {
    const origin = 'https://my-names-abababababab.unpacked.invalid'
    expect(isUnpackedCard({ origin })).toBe(true)
    expect(originWords({ builtIn: false, site: 'Unpacked · my-names', origin })).toBe('Unpacked · my-names')
    expect(originWords({ builtIn: false, origin })).toBe('Unpacked')
    expect(isUnpackedCard({ origin: 'https://prices.example' })).toBe(false)
  })

  it('has Open GUI only for a package that has a page, and the addresses the page serves', () => {
    const one = shelfCardOf(card('orivon.ipfs', 'IPFS', [member('network-node', 'IPFS node')], { hasGui: true }), {})
    const two = shelfCardOf(card('orivon.nym', 'Nym', [member('tunnel', 'Nym'), member('tunnel', 'Other')]), {})
    expect([one.hasGui, two.hasGui]).toEqual([true, false])
    expect(one.guiAddress).toBe('orivon://integrations/GUI/orivon.ipfs')
    expect(one.infoPath).toBe('/integrations/package/orivon.ipfs')
    expect([one.guiLabel, one.infoLabel]).toEqual(['Open GUI of IPFS', 'Info about IPFS'])
    expect([one.countWords, two.countWords]).toEqual(['1 integration', '2 integrations'])
  })

  it('writes a name into an address as one segment', () => {
    expect(infoPathOf('com.example.a-b_c')).toBe('/integrations/package/com.example.a-b_c')
    expect(guiAddressOf('a/b')).toBe('orivon://integrations/GUI/a%2Fb')
  })

  it('draws no verified mark on the card of a package the build carries: "Built in" is all its card says of where it comes from', () => {
    const shipped = shelfCardOf(card('orivon.ipfs', 'IPFS', [member('network-node', 'N')], { builtIn: false, carried: true, verified: true, site: 'ipfs.orivon.eth', origin: 'https://ipfs.orivon.eth' }), {})
    expect([shipped.origin, shipped.verified]).toEqual(['Built in', false])
  })

  it('carries whether the name is verified and whether the manifest names a picture', () => {
    const shown = shelfCardOf(card('org.example.app', 'App', [member('search', 'S')], { builtIn: false, verified: true, hasPicture: true }), {})
    expect([shown.verified, shown.hasPicture, shown.tint === tintOf('org.example.app')]).toEqual([true, true, true])
  })
})

describe('what a tile previews', () => {
  const rows = (...each: Array<[string, string]>): Array<Pick<IntegrationRow, 'id' | 'key'>> => each.map(([id, key]) => ({ id, key }))
  const cards = [
    card('orivon.ipfs', 'IPFS', [member('network-node', 'n', { entry: 'ipfs-node' }), member('data-gathering', 'l', { entry: 'load' })], { mark: 'ipfs' }),
    card('orivon.wallet', 'Orivon Wallet', [member('account', 'a', { entry: 'acc' })], { mark: 'orivon' }),
    card('com.example.prices', 'Prices', [member('network-node', 'p', { entry: 'x#feed' })], { builtIn: false }),
    card('orivon.model-aaaaaaaaaaaa', 'My model', [member('network-node', 'm', { entry: 'model' })])
  ]

  it('is the packages that hold a member of the type, in the shelf\'s order, each with its short title', () => {
    const shown = providersOf(providesOf({ view: 'type', type: 'network-node' }), cards, [], {})
    expect(shown.chips.map((chip) => chip.name)).toEqual(['IPFS', 'Prices', 'My model'])
    expect(providersOf(providesOf({ view: 'type', type: 'account' }), cards, [], {}).chips.map((chip) => chip.short)).toEqual(['Wallet'])
    expect(shown.more).toBe(0)
    expect(shown.moreTitle).toBe('')
  })

  it('draws the letter of a package with no mark, and its mark when it has one', () => {
    const [ipfs, prices] = providersOf({ type: 'network-node' }, cards, [], {}).chips
    expect(ipfs?.mark.src).toMatch(/ipfs/)
    expect(prices?.mark).toEqual({ name: 'Prices' })
  })

  it('stops at five and names the rest in the title of the "+N" chip', () => {
    const many = Array.from({ length: MAX_CHIPS + 2 }, (_, at) => card(`com.example.p${String(at)}`, `P${String(at)}`, [member('search', 's')]))
    const shown = providersOf({ type: 'search' }, many, [], {})
    expect(shown.chips).toHaveLength(MAX_CHIPS)
    expect(shown.more).toBe(2)
    expect(shown.moreTitle).toBe('2 more: P5, P6')
  })

  it('reads Loading as the data-gathering members and Models as the members whose rows answer the model code', () => {
    expect(providersOf(providesOf({ view: 'loading' }), cards, [], {}).chips.map((chip) => chip.name)).toEqual(['IPFS'])
    const models = providersOf(providesOf({ view: 'models' }), cards, rows(['model', 'LLM_0_1'], ['ipfs-node', 'IPFS_0_1']), {})
    expect(models.chips.map((chip) => chip.name)).toEqual(['My model'])
  })

  it('has no providers for a place that is no type\'s, and none for a type nothing provides', () => {
    expect(providesOf({ view: 'health' })).toBeNull()
    expect(providesOf({ view: 'index' })).toBeNull()
    expect(providersOf(null, cards, [], {}).chips).toEqual([])
    expect(providersOf({ type: 'extension' }, cards, [], {}).chips).toEqual([])
  })
})
