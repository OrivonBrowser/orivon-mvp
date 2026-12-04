// How a folder loaded as an integration is named: in the install and update questions, in a row's site, and by the words module both draw from.
import { describe, expect, it } from 'vitest'
import { slugOf, unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { describeInstall } from '../../integrations/install-prompt.js'
import type { PromptItem } from '../../integrations/install-prompt.js'
import { pageList } from '../../integrations/page-rows.js'
import { withUnpacked } from '../../integrations/row-decorators.js'
import { UNPACKED_SOURCE_FACT, UNPACKED_WORD, folderNameOf, unpackedOriginLine, unpackedPlaceOf, unpackedSite } from '../unpacked-words.js'
import { describeUpdate } from '../../integrations/update-prompt.js'
import type { UpdatePromptItem } from '../../integrations/update-prompt.js'
import { OTHER_ORIGIN, builtIn, installed, nodeDeclaration, seeded } from '../../integrations/tests/support.js'

const FOLDER = '/home/dev/my-names'
const ORIGIN = unpackedOrigin(slugOf(FOLDER, 'ab'.repeat(32)))
const NO_SCORE = { level: undefined, badge: undefined }
const SOURCE = { kind: 'unpacked', folder: FOLDER } as const

const item = (name: string, id = name.toLowerCase()): PromptItem => ({
  id: `${ORIGIN}#${id}`,
  name,
  type: 'search',
  grants: [{ id: 'search', risk: 3, words: 'Searches for you', optional: false }],
  uses: [],
  titles: {},
  conformance: undefined
})
const updating = (name: string, id?: string): UpdatePromptItem => ({ ...item(name, id), facts: [] })

describe('the words that name a folder', () => {
  it('takes the last part of a path, whichever separator the system writes, and the whole text when it has none', () => {
    expect(folderNameOf('/home/dev/my-names')).toBe('my-names')
    expect(folderNameOf('C:\\Users\\dev\\my-names\\')).toBe('my-names')
    expect(folderNameOf('my-names')).toBe('my-names')
    expect(folderNameOf('/')).toBe('/')
  })

  it('names the whole path where a question names the site, and the folder where a sentence does', () => {
    expect(unpackedOriginLine(FOLDER)).toBe(`Unpacked from this computer: ${FOLDER}`)
    expect(unpackedPlaceOf(FOLDER)).toBe('the folder my-names')
    expect(unpackedPlaceOf(FOLDER, true)).toBe('The folder my-names')
  })

  it('draws a row\'s site as Unpacked and the folder\'s name, or Unpacked alone when the folder is not known', () => {
    expect(unpackedSite('my-names')).toBe(`${UNPACKED_WORD} · my-names`)
    expect(unpackedSite(undefined)).toBe(UNPACKED_WORD)
    expect(unpackedSite('')).toBe(UNPACKED_WORD)
  })

  it('says in its fact that the files are a folder on this computer and that no site publishes them', () => {
    expect(UNPACKED_SOURCE_FACT).toBe('Source: a folder on this computer, loaded for testing. No site publishes it.')
  })
})

describe('the install question for a folder', () => {
  const asked = (items: readonly PromptItem[], source = true) => describeInstall({ origin: ORIGIN, ...(source ? { source: SOURCE } : {}), score: NO_SCORE, items }).question

  it('names the folder in the title and the message, shows its path where the site goes, and puts its source first', () => {
    const question = asked([item('Site search')])
    expect(question.origin).toBe(`Unpacked from this computer: ${FOLDER}`)
    expect(question.title).toBe('Add "Site search" from the folder my-names to your browser?')
    expect(question.message).toContain('Site search from the folder my-names will be used by your browser for every site.')
    expect(question.facts?.[0]).toBe(UNPACKED_SOURCE_FACT)
    expect(question.message).not.toContain('unpacked.invalid')
    expect(question.title).not.toContain('unpacked.invalid')
  })

  it('counts the integrations in the title when there are several', () => {
    expect(asked([item('One'), item('Two')]).title).toBe('Add 2 integrations from the folder my-names to your browser?')
  })

  it('is the question of a site, with no source line, when no folder is named', () => {
    const question = asked([item('Site search')], false)
    expect(question.title).toBe('Add Site search to your browser?')
    expect(question.facts).not.toContain(UNPACKED_SOURCE_FACT)
  })

  it('survives the panel\'s own cleaning whole', () => {
    const question = asked([item('Site search')])
    expect(normaliseSpec(question).facts).toEqual(question.facts)
    expect(normaliseSpec(question).title).toBe(question.title)
  })
})

describe('the update question for a folder', () => {
  const asked = (items: readonly UpdatePromptItem[], asks = true, source = true) => describeUpdate({ origin: ORIGIN, ...(source ? { source: SOURCE } : {}), score: NO_SCORE, items, asks }).question

  it('names the folder, says nobody publishes it first, and keeps the source line out of the rows after it', () => {
    const question = asked([updating('Site search')])
    expect(question.origin).toBe(`Unpacked from this computer: ${FOLDER}`)
    expect(question.title).toBe('Update "Site search" from the folder my-names?')
    expect(question.message).toBe('Site search from the folder my-names has a new version that asks for more.')
    expect(question.facts?.[0]).toBe(UNPACKED_SOURCE_FACT)
    expect(question.facts?.filter((fact) => fact === UNPACKED_SOURCE_FACT)).toHaveLength(1)
    expect(question.buttons).toEqual(['Keep the old version', 'Update'])
  })

  it('starts a sentence with The folder when several integrations are updated', () => {
    const question = asked([updating('One'), updating('Two')], false)
    expect(question.title).toBe('Update 2 integrations from the folder my-names?')
    expect(question.message).toBe('The folder my-names has a new version of these integrations.')
  })

  it('is the question of a site, with no source line, when no folder is named', () => {
    const question = asked([updating('Site search')], true, false)
    expect(question.title).toBe('Update Site search?')
    expect(question.facts).not.toContain(UNPACKED_SOURCE_FACT)
  })
})

describe('the page\'s row for a folder', () => {
  const stored = seeded(
    builtIn('ipfs-node', 'network-node', 'IPFS_0_1'),
    installed(nodeDeclaration('mine', ['IPFS_0_1']), 'IPFS_0_1', ORIGIN),
    installed(nodeDeclaration('theirs', ['IPFS_0_1']), 'IPFS_0_1', OTHER_ORIGIN)
  )
  const sitesOf = (list: ReturnType<typeof pageList>): Array<[string, string | undefined]> => list.rows.filter((row) => row.type === 'network-node').map((row) => [row.name, row.site])

  it('draws the site of a folder\'s row as Unpacked and the folder\'s name, and no other row\'s', () => {
    const list = withUnpacked(pageList(stored, []), (origin) => origin === ORIGIN ? 'my-names' : undefined)
    expect(sitesOf(list)).toEqual([['IPFS-NODE', undefined], ['MINE', 'Unpacked · my-names'], ['THEIRS', 'other.example']])
  })

  it('draws Unpacked alone for a folder that is no longer in the list', () => {
    const list = withUnpacked(pageList(stored, []), () => undefined)
    expect(sitesOf(list).find(([name]) => name === 'MINE')).toEqual(['MINE', 'Unpacked'])
  })

  it('changes nothing else in the list', () => {
    const before = pageList(stored, [])
    const after = withUnpacked(before, () => 'my-names')
    expect(after.groups).toEqual(before.groups)
    expect(after.rows.map(({ site: _site, ...rest }) => rest)).toEqual(before.rows.map(({ site: _site, ...rest }) => rest))
  })
})
