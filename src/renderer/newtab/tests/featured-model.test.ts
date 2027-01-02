import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { appsByKey, CATEGORIES, featuredProblems, findApps, firstDock, folderName, groupsOf, heldEntries, NO_PREFS, outsideApp, readPrefs, shortName, type FeaturedEntry } from '../featured-model.js'
import { iconUrl } from '../featured.js'

const FOLDER = join(import.meta.dirname, '../featured')
const shipped = JSON.parse(readFileSync(join(FOLDER, 'featured.json'), 'utf8')) as FeaturedEntry[]

const entry = (id: string, more: Partial<FeaturedEntry> = {}): FeaturedEntry => ({ id, name: id.toUpperCase(), summary: `Does ${id}`, url: `ipfs://${id}.orivonstack.eth`, icon: null, category: 'watch', ...more })
const ids = (apps: ReadonlyArray<{ id: string }>): string[] => apps.map((app) => app.id)
const entries = [entry('c', { dock: 30 }), entry('a', { dock: 10, category: 'chat', community: 'pear' }), entry('b'), entry('d', { category: 'chat', dock: 20 })]

describe('the dock of a person who never changed it', () => {
  it('holds the apps that say so, in their order', () => {
    expect(firstDock(entries, NO_PREFS)).toEqual(['a', 'd', 'c'])
  })

  it('starts with the app a profile was given, once, whether it is among them, elsewhere in the list or outside it', () => {
    expect(firstDock(entries, { newcomerPin: 'c' })).toEqual(['c', 'a', 'd'])
    expect(firstDock(entries, { newcomerPin: 'ipfs://b.orivonstack.eth' })).toEqual(['b', 'a', 'd', 'c'])
    expect(firstDock(entries, { newcomerPin: 'https://b.orivonstack.eth/' })[0]).toBe('b')
    expect(firstDock(entries, { newcomerPin: 'ledger' })).toEqual(['ledger', 'a', 'd', 'c'])
  })
})

describe('the apps the page can draw', () => {
  it('are the shipped ones, and the one a profile was given from outside them', () => {
    expect([...appsByKey(entries, NO_PREFS).keys()]).toEqual(['c', 'a', 'b', 'd'])
    expect(appsByKey(entries, { newcomerPin: 'freetube', newcomerName: 'FreeTube' }).get('freetube')).toMatchObject({ name: 'FreeTube', url: 'ipfs://freetube.orivonstack.eth', icon: null })
    expect(appsByKey(entries, { newcomerPin: 'a', newcomerName: 'Another' }).get('a')?.name).toBe('A')
  })

  it('names an outsider by its address when it has no Orivon name', () => {
    expect(outsideApp('https://app.example/')).toMatchObject({ name: 'app.example', url: 'https://app.example/' })
    expect(outsideApp('not an app')).toBeNull()
  })
})

describe('the groups of All apps', () => {
  it('are each category then each community, by name, with nothing hidden and no empty group', () => {
    expect(groupsOf(entries, ['b']).map((group) => [group.name, ids(group.apps)])).toEqual([['Watch & listen', ['c']], ['Chat & forums', ['a', 'd']], ['Made with Pear', ['a']]])
  })

  it('order an Orivon app by the name it shows', () => {
    const named = [entry('x', { name: 'Orivon Alpha' }), entry('y', { name: 'Beta' })]
    expect(ids(groupsOf(named, [])[0]?.apps ?? [])).toEqual(['x', 'y'])
    expect([shortName('Orivon Share'), shortName('Orivon')]).toEqual(['Share', 'Orivon'])
  })
})

describe('finding an app', () => {
  const list = [entry('mail', { name: 'Mail', summary: 'Letters' }), entry('email', { name: 'Email' }), entry('post', { name: 'Post', summary: 'Sends mail' }), entry('talk', { name: 'Talk', category: 'chat', community: 'pear' })]

  it('puts a name that starts with it first, then a name that holds it, then what an app does', () => {
    expect(ids(findApps(list, [], ' MAIL '))).toEqual(['mail', 'email', 'post'])
  })

  it('finds by group and by community, and nothing hidden', () => {
    expect(ids(findApps(list, [], 'forums'))).toEqual(['talk'])
    expect(ids(findApps(list, [], 'pear'))).toEqual(['talk'])
    expect(findApps(list, ['talk'], 'pear')).toEqual([])
    expect(findApps(list, [], '  ')).toEqual([])
  })
})

describe('a new folder', () => {
  it('is named after the group its two apps share', () => {
    expect(folderName(entries, 'a', 'd')).toBe('Chat')
    expect(folderName(entries, 'a', 'b')).toBe('Folder')
    expect(folderName(entries, 'a', 'https://elsewhere.example/')).toBe('Folder')
  })
})

describe('readPrefs', () => {
  it('reads what main answers, piece by piece', () => {
    const answer = { newcomerPin: 'a', newcomerName: 'A', dock: [{ app: 'b' }, { name: 'F', apps: ['c', 4, 'd'] }, { app: 7 }, null], home: [{ app: 'e', x: -2, y: 1 }, { app: 'f', x: 0.5, y: 1 }, { app: 'g' }], hidden: ['h', 4] }
    expect(readPrefs(answer)).toEqual({ newcomerPin: 'a', newcomerName: 'A', dock: [{ app: 'b' }, { name: 'F', apps: ['c', 'd'] }], home: [{ app: 'e', x: -2, y: 1 }], hidden: ['h'] })
  })

  it('falls back to none for anything else', () => {
    expect(readPrefs(undefined)).toEqual(NO_PREFS)
    expect(readPrefs({ newcomerPin: 3, dock: 'x', home: 4, hidden: null })).toEqual(NO_PREFS)
  })
})

describe('the shipped featured apps', () => {
  it('are sound: one id, one address and one dock place each, icons that exist, a summary that fits its line', () => {
    expect(featuredProblems(shipped, (file) => existsSync(join(FOLDER, file)))).toEqual([])
  })

  it('leave no icon in the folder that none of them shows', () => {
    const used = new Set(shipped.map((app) => app.icon))
    expect(readdirSync(FOLDER).filter((file) => !/\.(?:json|md)$/.test(file) && !used.has(file))).toEqual([])
    expect(iconUrl(null)).toBeNull()
  })

  it('have an app in every category', () => {
    for (const { id } of CATEGORIES) expect(shipped.some((app) => app.category === id), id).toBe(true)
  })

  it('have no entry held back for lagging a security or funds fix', () => {
    expect(heldEntries(shipped), 'remove the entry or clear its "hold" once the port has caught up').toEqual([])
    expect(heldEntries([entry('x', { hold: { reason: 'lags a funds fix' } }), entry('y')])).toEqual(['x: lags a funds fix'])
  })
})

describe('featuredProblems', () => {
  const found = (...list: FeaturedEntry[]): string[] => featuredProblems(list, () => false)

  it('takes a .eth name, and a site\'s own key', () => {
    expect(found(entry('a', { url: 'ipfs://app.someone.eth' }), entry('b', { url: 'https://page.someone.eth/' }), entry('c', { url: `scheme://${'k51'.repeat(20)}` }))).toEqual([])
  })

  it('refuses a server\'s address, a script and a name that is no .eth', () => {
    for (const url of ['https://x.example', 'javascript:alert(1)', 'http://x.eth', 'ipfs://x.example', 'ipfs://a.eth/path', `https://${'k51'.repeat(20)}`, 'orivon://settings/']) expect(found(entry('x', { url }))).toEqual(['x: the url is neither a .eth name nor a site by its own key'])
  })

  it('reports each kind of problem', () => {
    expect(found(entry('x', { dock: 1 }), entry('x', { dock: 1, summary: '' }))).toEqual(['x: the id is used twice', 'x: the url is used twice', 'x: the summary is empty or longer than 40 characters', 'x: the dock place is not a number of its own'])
    expect(found(entry('Y', { icon: 'missing.webp', name: ' ', category: 'other' as never, community: 'none' as never }))).toEqual(['Y: the id is not a lowercase slug', 'Y: the url is neither a .eth name nor a site by its own key', 'Y: the name is empty', 'Y: the icon missing.webp is not in featured/', 'Y: there is no category other', 'Y: there is no community none'])
  })
})
