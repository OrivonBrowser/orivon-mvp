import { describe, expect, it } from 'vitest'
import type { KeptSite } from '../kept-grants.js'
import { KEPT_REMOVE_WARNING, Ordinals, SET_ASIDE_WAY, keptBundleWords, keptSiteConfirm, keptSiteWords, numbered, onTheFlyHeldWords } from '../kept-words.js'

const SITE = 'https://site.example'
const site = (extra: Partial<KeptSite> = {}): KeptSite => ({ origin: SITE, records: 1, bundle: false, alsoFor: [], ...extra })

describe('the words of a site a record this version cannot read is kept for', () => {
  it('say in the singular what one record holds, and the way out', () => {
    const words = keptSiteWords(site(), false)
    expect(words).toContain('1 record that this version of Orivon cannot read is kept for this site.')
    expect(words).toContain('This version leaves it as written and acts on nothing it names')
    expect(words).toContain('a copy of grants.json is kept first')
    expect(words).not.toContain('files the site runs from')
  })

  it('say it in the plural for several records, and name the files only when a record holds them', () => {
    const words = keptSiteWords(site({ records: 3, bundle: true }), false)
    expect(words).toContain('3 records that this version of Orivon cannot read are kept for this site.')
    expect(words).toContain('leaves them as written and acts on nothing they name')
    expect(words).toContain('and the files the site runs from stay as they are')
  })

  it('say a row of installed.json stays and cannot be set aside only when one is kept', () => {
    expect(keptSiteWords(site(), true)).toContain('An installed integration of this site that this version cannot read stays too, and cannot be set aside here.')
    expect(keptSiteWords(site(), false)).not.toContain('cannot be set aside here')
  })

  it('name the other sites a record also names, in the singular and the plural', () => {
    expect(keptSiteWords(site({ alsoFor: ['https://far.example'] }), false)).toContain('also names https://far.example: setting it aside takes it from that site\'s card too.')
    expect(keptSiteWords(site({ alsoFor: ['https://a.example', 'https://b.example'] }), false)).toContain('also names https://a.example, https://b.example: setting it aside takes it from their cards too.')
    expect(keptSiteWords(site(), false)).not.toContain('also names')
  })

  it('confirm in words what the second press ends, and that a newer version will not find the records', () => {
    const one = keptSiteConfirm(site())
    expect(one).toContain('Press again to set it aside. A copy of grants.json is kept first.')
    expect(one).toContain('what the integrations it held were given (their grants, their use of an Account and the choice to run them for the site)')
    expect(one).toContain('a newer version of Orivon will no longer find it in grants.json')
    expect(keptSiteConfirm(site({ records: 2 }))).toContain('Press again to set them aside.')
    expect(keptSiteConfirm(site({ alsoFor: ['https://far.example'] }))).toContain('also names https://far.example')
  })
})

describe('why a site\'s own integration does not run while a record holds it', () => {
  it('tells how to let the site offer it again when a record alone holds it', () => {
    const words = onTheFlyHeldWords({ records: 1, rows: false, bundle: false }, true)
    expect(words).toContain('A record this version of Orivon cannot read holds this integration, so it does not run for this site.')
    expect(words).toContain(`To let the site offer it again, ${SET_ASIDE_WAY}.`)
    expect(words).not.toContain('Adding it to the browser')
  })

  it('adds that an install runs it for every site only when the record does not name it and holds no files', () => {
    expect(onTheFlyHeldWords({ records: 1, rows: false, bundle: false }, false)).toContain('Adding it to the browser runs it for every site instead.')
    expect(onTheFlyHeldWords({ records: 1, rows: false, bundle: true }, false)).not.toContain('Adding it to the browser')
  })

  it('promises no way out when a kept row of installed.json holds it too, or no record that names the site does', () => {
    for (const hold of [{ records: 1, rows: true, bundle: false }, { records: 0, rows: true, bundle: false }, { records: 0, rows: false, bundle: false }]) {
      const words = onTheFlyHeldWords(hold, true)
      expect(words).toContain('The record stays until a version of Orivon that can read it changes it.')
      expect(words).not.toContain('set the record aside')
    }
  })
})

describe('the words of the files a record holds', () => {
  it('say a named bundle is another version of the files, and a pinned one is taken to be the files now served', () => {
    expect(keptBundleWords(SITE, 'named')).toContain(`An integration of ${SITE} that this version of Orivon cannot read runs another version of the site's files`)
    expect(keptBundleWords(SITE, 'pinned')).toContain('in a form this version cannot read, so this version takes them to be the files the site is pinned to now')
    for (const kind of ['named', 'pinned'] as const) expect(keptBundleWords(SITE, kind)).toContain(SET_ASIDE_WAY)
  })

  it('warn before a removal that the files stay and name the way to free them', () => {
    expect(KEPT_REMOVE_WARNING).toContain('Removing this integration leaves those files as they are')
    expect(KEPT_REMOVE_WARNING).toContain(`To free the files, ${SET_ASIDE_WAY}.`)
  })
})

describe('the numbers a report note is given', () => {
  it('follow the summary in brackets', () => {
    expect(numbered('Something happened', 2)).toBe('Something happened (2)')
  })

  it('go to a site or an integration in the order it is first seen, and a key keeps its number', () => {
    const ordinals = new Ordinals()
    expect([ordinals.of('a'), ordinals.of('b'), ordinals.of('a'), ordinals.of('c')]).toEqual([1, 2, 1, 3])
  })

  it('stop at 99, which every later key shares', () => {
    const ordinals = new Ordinals()
    for (let each = 1; each <= 99; each++) expect(ordinals.of(`key-${String(each)}`)).toBe(each)
    expect(ordinals.of('one-more')).toBe(99)
    expect(ordinals.of('another')).toBe(99)
    expect(ordinals.of('key-1')).toBe(1)
  })
})
