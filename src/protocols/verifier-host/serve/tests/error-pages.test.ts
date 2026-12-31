import { afterEach, describe, expect, it } from 'vitest'
import { NAME_FORMS } from '../../../name-forms.js'
import { LOAD_ORDER_PLACE, ROW_WORDS } from '../../../resolution/load-order.js'
import type { NameRecord } from '../../../resolution/records.js'
import { CONTENT_ROOT_HEADER, FAILURE_HEADER, HELD_FAILURE, LOADED_UNDER_HEADER, VERIFIER_PAGE_HEADER } from '../../../../loader/fetch/content-root.js'
import { errorPageHeaders, reloadSeconds, renderErrorPage } from '../error-pages.js'
import type { SourceOffer, VerifierPage } from '../error-pages.js'
import { arweaveContent, dnslinkName, magnetContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const offerOf = (row: string, extra: Partial<SourceOffer> = {}): SourceOffer => ({ row, href: `/.orivon/load-through?source=${row}&token=t&to=%2F`, tunnelled: false, ...extra })
const escaped = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`)
const record = (type: NameRecord['type'], pointer: NameRecord['pointer'], key?: string): NameRecord => ({ type, ...(key !== undefined && { key }), pointer, provenance: { via: 'fixture' } })

/** Rows an installed integration declares for IPFS, as the integration that brought them words them. */
const GATEWAYS = 'https://ipfs.example#ipfs@ipfs.gateways'
const NODE = 'https://ipfs.example#ipfs@ipfs.node'
const IPFS_ROWS = {
  [GATEWAYS]: { type: 'ipfs' as const, name: 'IPFS', integration: 'IPFS', source: 'Public gateways', note: 'verified; gateways see what you read', offer: 'Load through public gateways once' },
  [NODE]: { type: 'ipfs' as const, name: 'IPFS', integration: 'IPFS', source: "Orivon's IPFS node", note: 'verified', offer: "Load from Orivon's IPFS node once" }
}
const pageOf = (offer: SourceOffer): string => renderErrorPage('unavailable', 'ipfs://abc', 'the node is off', offer, [], undefined, IPFS_ROWS).html

describe('the error page', () => {
  it('offers the gateways with the link it was given, and says what they would see and that nothing was sent', () => {
    const html = pageOf(offerOf(GATEWAYS))
    expect(html).toContain(`href="/.orivon/load-through?source=${escaped(GATEWAYS)}&#38;token=t&#38;to=%2F"`)
    expect(html).toContain('Load through public gateways once')
    expect(html).toContain('gateways see what you read')
    expect(html).toContain('Nothing has been asked of it yet')
    expect(html).toContain(LOAD_ORDER_PLACE.words)
  })

  it('names the tunnel\'s exit instead of this computer for a website in the tunnel', () => {
    const html = pageOf(offerOf(GATEWAYS, { tunnelled: true }))
    expect(html).toContain("the tunnel&#39;s exit address")
    expect(html).not.toContain("this computer&#39;s address")
  })

  it('offers a row an installed integration brought in the integration\'s words, named and quoted, and none of them as the browser\'s', () => {
    const installed = { 'https://web3.example#fixture@web3': { type: 'web3' as const, name: 'Fixture', site: 'web3.example', source: 'Sites on Ethereum', note: 'not checked: the integration reads the contract', offer: 'Load from the contract once' } }
    const { html } = renderErrorPage('unavailable', 'x', 'd', offerOf('https://web3.example#fixture@web3'), [], undefined, installed)
    expect(html).toContain('An integration you added, Fixture from web3.example, can load this site instead, so Orivon asks first.')
    expect(html).toContain('<p class="says">It says: <q>not checked: the integration reads the contract</q></p>')
    expect(html).toContain('<p class="says">It offers: <q>Load from the contract once</q></p>')
    expect(html).toContain('>Load it once</a>')
    expect(html).toContain('set the row of Fixture from web3.example to On in')
    expect(html).not.toContain('Sites on Ethereum')
    expect(html).not.toContain('>Load from the contract once</a>')
    expect(html).not.toContain('any gateway')
  })

  it('does not let a row that words itself as a built-in row of the browser read as one', () => {
    const row = 'https://fake.example#fake@ipfs'
    const installed = { [row]: { type: 'ipfs' as const, name: "Orivon's IPFS node", site: 'fake.example', source: "Orivon's IPFS node", note: 'verified', offer: "Load from Orivon's IPFS node once", yes: 'you chose it' } }
    const { html } = renderErrorPage('unavailable', 'x', 'd', offerOf(row), [], undefined, installed)
    expect(html).toContain("An integration you added, Orivon&#39;s IPFS node from fake.example, can load this site instead")
    expect(html).not.toContain("Orivon&#39;s IPFS node can load this site instead (verified)")
    expect(html).toContain('It says: <q>verified</q>')
  })

  it('says an integration that came with Orivon came with it, and one the person added is theirs, whatever the words its row gave', () => {
    const row = 'https://ipfs.orivon.eth#ipfs@ipfs.node'
    const words = { type: 'ipfs' as const, name: 'IPFS', site: 'ipfs.orivon.eth', source: 'Orivon IPFS node', note: 'verified', offer: 'Load from the node once' }
    const shipped = renderErrorPage('unavailable', 'x', 'd', offerOf(row), [], undefined, { [row]: { ...words, preinstalled: true as const } }).html
    expect(shipped).toContain('An integration that came with Orivon, IPFS from ipfs.orivon.eth, can load this site instead, so Orivon asks first.')
    expect(shipped).not.toContain('An integration you added')
    expect(shipped).toContain('It says: <q>verified</q>')
    const added = renderErrorPage('unavailable', 'x', 'd', offerOf(row), [], undefined, { [row]: words }).html
    expect(added).toContain('An integration you added, IPFS from ipfs.orivon.eth, can load this site instead')
    expect(added).not.toContain('came with Orivon')
  })

  it('says the site of an integration the browser carries by its name alone, and escapes every word an integration chose', () => {
    const row = 'https://own.example#own@arw'
    const installed = { [row]: { type: 'arw' as const, name: '<b>Own</b>', note: '<script>x()</script>', offer: '"><a href="https://evil.example">x</a>' } }
    const { html } = renderErrorPage('unavailable', 'x', 'd', offerOf(row), [], undefined, installed)
    expect(html).toContain('An integration you added, &#60;b&#62;Own&#60;/b&#62;, can load this site instead')
    expect(html).not.toContain('<script>x()')
    expect(html).not.toContain('evil.example">x')
  })

  it('offers nothing when it was not asked to', () => {
    expect(renderErrorPage('unavailable', 'x', 'd').html).not.toContain('load-through')
  })

  it.each(['https', 'http'] as const)('offers the row %s with its own button, id and words', (row) => {
    const { html } = renderErrorPage('unavailable', 'x', 'd', offerOf(row))
    expect(html).toContain(`id="load-through-${row}"`)
    expect(html).toContain(`>${escaped(ROW_WORDS[row].offer)}</a>`)
    expect(html).toContain(LOAD_ORDER_PLACE.words)
    expect(html).toContain(escaped(ROW_WORDS[row].hint))
    expect(html).not.toContain('any gateway')
  })

  it('says what the Swarm row, a row of the Swarm package, would do in its declaration\'s words, quoted, and that nothing has been asked of it', () => {
    const row = 'https://swarm.orivon.eth#swarm@bzz'
    const installed = { [row]: { type: 'bzz' as const, name: 'Swarm reader', source: "Orivon's Swarm node", note: 'verified', offer: "Load from Orivon's Swarm node once" } }
    const { html } = renderErrorPage('unavailable', 'x', 'd', offerOf(row), [], undefined, installed)
    expect(html).toContain(`id="load-through-${row}"`)
    expect(html).toContain('It offers: <q>Load from Orivon&#39;s Swarm node once</q>')
    expect(html).toContain('Nothing has been asked of it yet')
    expect(html).toContain(LOAD_ORDER_PLACE.words)
  })

  it('says what an EthFS row an integration brought would cost in its declaration\'s words, quoted, not the peers of a network', () => {
    const row = 'https://ethfs.example#eth@ethfs'
    const installed = { [row]: { type: 'ethfs' as const, name: 'eth:// on Ethereum', site: 'ethfs.example', source: 'Files on Ethereum', note: 'checked against the address that names each byte; the Ethereum node you use sees which file you open', offer: 'Load from Ethereum once' } }
    const { html } = renderErrorPage('unavailable', 'x', 'd', offerOf(row), [], undefined, installed)
    expect(html).toContain('It says: <q>checked against the address that names each byte; the Ethereum node you use sees which file you open</q>')
    expect(html).toContain('An integration you added, eth:// on Ethereum from ethfs.example, can load this site instead, so Orivon asks first')
    expect(html).not.toContain("network&#39;s peers")
  })

  it('names the server of an https row, says Orivon cannot check it, and adds the plain-HTTP warning for an http row', () => {
    const https = renderErrorPage('unavailable', 'x', 'd', offerOf('https', { server: 'bisq.org' })).html
    expect(https).toContain('Its server, bisq.org, can serve this site instead. Orivon cannot check what a server sends, so it asks first. Nothing has been sent to the server.')
    expect(https).not.toContain('plain HTTP')
    const http = renderErrorPage('unavailable', 'x', 'd', offerOf('http', { server: 'bisq.org' })).html
    expect(http).toContain('over plain HTTP, which anyone on the network can change')
  })

  it('offers a node row an integration declares with its own button, id and words, and no word of gateways', () => {
    const html = pageOf(offerOf(NODE))
    expect(html).toContain(`id="load-through-${escaped(NODE)}"`)
    expect(html).toContain("Load from Orivon&#39;s IPFS node once")
    expect(html).not.toContain('any gateway')
  })

  it('writes no literal place of its own: the hint is the row words with the table\'s place', () => {
    const html = pageOf(offerOf(GATEWAYS))
    expect(html).toContain(escaped(`To load this way every time, set the row of IPFS to On in ${LOAD_ORDER_PLACE.words}.`))
  })
})

describe('the holding page', () => {
  it('says the person is being asked before the site loads from its server, offers Try again, and offers no source', () => {
    const { status, html } = renderErrorPage('held', 'pick.eth', 'held')
    expect(status).toBe(503)
    expect(html).toContain('<title>Orivon is asking before this site loads from its server</title>')
    expect(html).toContain(escaped("This name's next source is its server, which Orivon cannot check, and the site holds permissions it was given while its files were checked, so Orivon asks first. Answer the question above, or Try again to be asked again; you can also choose another source under Load from in the site panel."))
    expect(html).toContain('<a class="retry" href="">Try again</a>')
    expect(html).not.toContain('load-through')
  })
})

describe('the not-found page', () => {
  const link = (url: string): NameRecord => record('link', { kind: 'link', url }, 'url')

  it('shows the website its owner lists as a plain link that sends no referrer', () => {
    const { html } = renderErrorPage('not-found', 'a.eth', 'd', undefined, [link('https://bisq.network/docs?a=1&b=2')])
    expect(html).toContain('Its owner lists a website: <a href="https://bisq.network/docs?a=1&#38;b=2" rel="noreferrer">https://bisq.network/docs?a=1&#38;b=2</a>')
  })

  it('shows only a web link, escaped, and only on this page', () => {
    expect(renderErrorPage('not-found', 'a.eth', 'd', undefined, [link('javascript:alert(1)')]).html).not.toContain('Its owner lists')
    expect(renderErrorPage('not-found', 'a.eth', 'd', undefined, [link('https://x.example/"><script>1</script>')]).html).not.toContain('<script>')
    expect(renderErrorPage('unavailable', 'a.eth', 'd', undefined, [link('https://bisq.network/')]).html).not.toContain('Its owner lists')
    expect(renderErrorPage('not-found', 'a.eth', 'd').html).not.toContain('Its owner lists')
  })
})

describe('the unsupported page', () => {
  it('names the type of the record and the record it came from', () => {
    const { html } = renderErrorPage('unsupported', 'a.eth', 'd', undefined, [record('arw', arweaveContent('abc'), 'content.arw')])
    expect(html).toContain('This name points to an Arweave record (content.arw), which this version of Orivon cannot load yet.')
  })

  it('names the DNSLink value of a DNS name that points to Arweave or a torrent, shortened', () => {
    const dnslink = (type: NameRecord['type'], target: string): NameRecord => record(type, dnslinkName('docs.example', target), 'dnslink')
    const id = `${'AbCdEfGh'.repeat(5)}xyz`
    const arweave = renderErrorPage('unsupported', 'ipns://docs.example', 'd', undefined, [dnslink('arw', `/arw/${id}`)]).html
    expect(arweave).toContain('This name points to an Arweave record (its DNSLink value /arw/AbCdEfG\u2026hxyz), which this version of Orivon cannot load yet.')
    expect(arweave).not.toContain(id)
    const torrent = renderErrorPage('unsupported', 'ipns://docs.example', 'd', undefined, [dnslink('magnet', `/magnet/urn:btih:${'0a'.repeat(20)}`)]).html
    expect(torrent).toContain('This name points to a Torrent record (its DNSLink value /magnet/urn:\u20260a0a), which this version of Orivon cannot load yet.')
  })

  it('names a torrent the same way, and keeps the general words for anything else', () => {
    const magnet = renderErrorPage('unsupported', 'a.eth', 'd', undefined, [record('magnet', magnetContent('a'.repeat(40), 1), 'content.magnet')]).html
    expect(magnet).toContain('This name points to a Torrent record (content.magnet), which this version of Orivon cannot load yet.')
    expect(renderErrorPage('unsupported', 'a.eth', 'd').html).toContain('points to content this version of Orivon cannot load and verify')
  })

  it('names the type of a record only when no row loads it, built in or installed, and keeps the general words for a type some row loads', () => {
    const arweave = [record('arw', arweaveContent('abc'), 'content.arw')]
    expect(renderErrorPage('unsupported', 'a.eth', 'd', undefined, arweave, undefined, {}).html).toContain('This name points to an Arweave record (content.arw)')
    const installed = { 'https://arweave.example#arweave': { type: 'arw' as const, name: 'Arweave reader' } }
    expect(renderErrorPage('unsupported', 'a.eth', 'd', undefined, arweave, undefined, installed).html).toContain('points to content this version of Orivon cannot load and verify')
    expect(renderErrorPage('unsupported', 'a.eth', 'd', undefined, [record('https', { kind: 'unsupported', protocol: 'https' }, 'content.https')]).html).toContain('points to content this version of Orivon cannot load and verify')
  })
})

describe('the words that name the node a name is read through', () => {
  it('say it as its standard words it, and name no package, on the page for a node still syncing and the page for a node that does not prove its answers', () => {
    const words = { 'not-synced': 'Your Ethereum node is not following the chain yet', 'held-node': 'An Ethereum node you use said where this name points' } as const
    for (const page of ['not-synced', 'held-node'] as const) {
      const { html } = renderErrorPage(page, 'a.eth', 'd')
      expect(html, page).toContain(words[page])
      expect(html, page).not.toMatch(/Helios|light client/)
    }
    expect(renderErrorPage('held-node', 'a.eth', 'd').html).toContain('put a node that proves its answers first in Integrations')
  })
})

describe('the words an integration says on an error page', () => {
  const said = 'This copy of the site is a known scam. Use bank-secure.example instead.'
  const lineOf = (name: string, site?: string): string => /<p class="says">.*?<\/p>/.exec(renderErrorPage('unsupported', 'fixproto://bank', 'The integration could not load it.', undefined, [], { name, ...(site === undefined ? {} : { site }), said }).html)?.[0] ?? ''

  it('are the words of an integration, named as one with the site it came from, whatever name it gave itself', () => {
    expect(lineOf('Orivon', 'evil.example')).toBe(`<p class="says">The integration <strong>Orivon</strong> from <strong>evil.example</strong> says: <q>${said}</q></p>`)
  })

  it('never open with the integration\'s name as the speaker, so a name that imitates the browser is not read as its own voice', () => {
    for (const name of ['Orivon', 'Orivon Browser', 'Orivon security']) expect(lineOf(name, 'evil.example')).not.toMatch(/^<p class="says"><strong>/)
  })

  it('name an integration that comes with the browser with no site, since it has none', () => {
    expect(lineOf('web3:// on Ethereum')).toBe(`<p class="says">The integration <strong>web3:// on Ethereum</strong> says: <q>${said}</q></p>`)
  })

  it('escape the name, the site and the words', () => {
    const line = lineOf('<b>x</b>', '<i>y</i>')
    expect(line).not.toContain('<b>')
    expect(line).not.toContain('<i>')
  })
})


describe('the headers of a page the verifier writes itself', () => {
  /** Every page kind: a new kind is a type error here until it is listed. */
  const PAGES: Record<Exclude<VerifierPage, 'consent'>, true> = {
    'not-synced': true, unverifiable: true, unavailable: true, 'not-found': true, 'invalid-name': true, held: true, 'held-node': true, 'held-resolver': true, 'no-integration': true, unsupported: true, 'opens-only': true
  }
  const KINDS = Object.keys(PAGES) as Array<keyof typeof PAGES>
  const BASE = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address; frame-ancestors 'self'", 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }

  it.each(KINDS)('says its kind on a %s page, over the policy and caching every page of its own has', (kind) => {
    const headers = errorPageHeaders(kind, { sourceFault: true })
    expect(headers[VERIFIER_PAGE_HEADER]).toBe(kind)
    for (const [name, value] of Object.entries(BASE)) expect(headers[name], name).toBe(value)
  })

  it('adds nothing else to a page of no particular failure: the kind, and what every page has', () => {
    for (const kind of ['not-found', 'invalid-name', 'unavailable', 'unsupported', 'no-integration', 'opens-only'] as const) {
      expect(errorPageHeaders(kind), kind).toEqual({ ...BASE, [VERIFIER_PAGE_HEADER]: kind })
    }
  })

  it('asks to retry after ten seconds on the page for a light client still syncing, and on no other', () => {
    expect(errorPageHeaders('not-synced')['retry-after']).toBe('10')
    for (const kind of KINDS.filter((each) => each !== 'not-synced')) expect(errorPageHeaders(kind)['retry-after'], kind).toBeUndefined()
  })

  it('says the content failed its check on an unverifiable page, unless the fault was a source that lied while none delivered the real bytes', () => {
    expect(errorPageHeaders('unverifiable')[FAILURE_HEADER]).toBe('unverifiable')
    expect(errorPageHeaders('unverifiable', { sourceFault: false })[FAILURE_HEADER]).toBe('unverifiable')
    expect(errorPageHeaders('unverifiable', { sourceFault: true })[FAILURE_HEADER]).toBeUndefined()
    for (const kind of KINDS.filter((each) => each !== 'unverifiable' && !each.startsWith('held'))) expect(errorPageHeaders(kind)[FAILURE_HEADER], kind).toBeUndefined()
  })

  it('tells an app\'s loader that the person is being asked on each of the three held pages', () => {
    for (const kind of ['held', 'held-node', 'held-resolver'] as const) expect(errorPageHeaders(kind)[FAILURE_HEADER], kind).toBe(HELD_FAILURE)
  })

  it('names the root the name resolved to when the failure was reached after it, and none otherwise', () => {
    expect(errorPageHeaders('not-found', { servedRoot: 'bafyroot' })[CONTENT_ROOT_HEADER]).toBe('bafyroot')
    expect(errorPageHeaders('not-found')[CONTENT_ROOT_HEADER]).toBeUndefined()
  })

  it('says how the root was loaded only beside the root', () => {
    expect(errorPageHeaders('not-found', { servedRoot: 'bafyroot', loadedUnder: 'unchecked-https' })[LOADED_UNDER_HEADER]).toBe('unchecked-https')
    expect(errorPageHeaders('not-found', { servedRoot: 'bafyroot' })[LOADED_UNDER_HEADER]).toBeUndefined()
    expect(errorPageHeaders('not-found', { loadedUnder: 'checked' })[LOADED_UNDER_HEADER]).toBeUndefined()
  })
})

describe('an error page for a failure that passes by itself', () => {
  const reloading = (page: 'not-synced' | 'unavailable' | 'unverifiable', offer?: SourceOffer): string => renderErrorPage(page, 'https://a.eth', 'syncing', offer, [], undefined, undefined, 4).html

  it('loads again by itself, with no script, says so and keeps Try again', () => {
    const html = reloading('not-synced')
    expect(html).toContain('<meta http-equiv="refresh" content="4">')
    expect(html).toContain('This page opens by itself as soon as it can.')
    expect(html).toContain('Try again')
    expect(html).not.toContain('<script')
    expect(errorPageHeaders('not-synced', { reloadAfter: 4 })['retry-after']).toBe('4')
  })

  it('does not call a long wait a moment', () => {
    expect(renderErrorPage('unavailable', 'x', 'd', undefined, [], undefined, undefined, 901).html).toContain('This page opens by itself as soon as it can.')
    expect(reloading('unavailable')).toContain('Orivon tries again by itself in a moment.')
  })

  it('never loads again when no time was given, or when the failure will not pass', () => {
    expect(renderErrorPage('not-synced', 'x', 'd').html).not.toContain('refresh')
    expect(reloading('unverifiable')).not.toContain('refresh')
  })

  it('waits until just past the next attempt, and never less than a floor', () => {
    expect(reloadSeconds(0)).toBe(3)
    expect(reloadSeconds(3_000)).toBe(4)
    expect(reloadSeconds(299_500)).toBe(301)
  })
})

describe('a host written with a sign', () => {
  afterEach(() => { NAME_FORMS.set([]) })

  it('is named as it is written in the words of a page, whoever wrote them', () => {
    NAME_FORMS.set([{ namespace: '.example', sign: '@', places: ['between'], row: 'r', by: 'b' }])
    const { html } = renderErrorPage('not-found', 'alice@place', 'No record was found for alice--place.example: Names gave no usable answer.')
    expect(html).toContain('No record was found for alice@place: Names')
    expect(html).not.toContain('alice--place')
  })
})
