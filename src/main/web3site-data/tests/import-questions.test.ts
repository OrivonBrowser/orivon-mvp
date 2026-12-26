import { describe, expect, it } from 'vitest'
import type { CodeGrantPlan, PlanCode, PlanGroup } from '../../../broker/use-contracts.js'
import type { CodeFacts } from '../../consent/code-grant-words.js'
import { normaliseSpec } from '../../shell/question/question-spec.js'
import { archiveReplaceQuestion, archivedCodeOffer, fileCountWords, folderReplaceQuestion, importChoiceQuestion, permissionsQuestion, sizeWords } from '../import-questions.js'

describe('folderReplaceQuestion', () => {
  it('asks in the warning style, with Replace guarded and Cancel the way out', () => {
    const spec = folderReplaceQuestion('site.example', 'lounge-home', 214, 12_994_000)
    expect(spec).toMatchObject({
      kind: 'confirm',
      warning: true,
      title: 'Replace the files of site.example?',
      message: 'Its files are replaced by the 214 files (12 MB) in lounge-home.',
      buttons: ['Replace', 'Cancel'],
      cancelId: 1,
      guarded: [0]
    })
    expect(spec.detail).toBe('Its browser storage and permissions stay as they are. Browser storage from another app, such as a desktop app\'s own database, is not imported.')
  })

  it('says "1 file" for one', () => {
    expect(folderReplaceQuestion('a.example', 'x', 1, 5).message).toBe('Its files are replaced by the 1 file (5 bytes) in x.')
    expect(fileCountWords(0)).toBe('0 files')
  })
})

describe('sizeWords', () => {
  it.each([[0, '0 bytes'], [1023, '1023 bytes'], [1024, '1.0 KB'], [1536, '1.5 KB'], [10 * 1024, '10 KB'], [1024 * 1024 - 1, '1.0 MB'], [3 * 1024 ** 3, '3.0 GB']])('%d is %s', (bytes, words) => {
    expect(sizeWords(bytes)).toBe(words)
  })
})

describe('importChoiceQuestion', () => {
  it('offers the export file, the folder and a way out, saying what each brings', () => {
    const spec = importChoiceQuestion('site.example')
    expect(spec).toMatchObject({ title: 'Import into site.example', message: 'What do you want to import?', buttons: ['Export file...', 'Folder...', 'Cancel'], cancelId: 2 })
    expect(spec.detail).toBe('An export made by Orivon brings back its files, browser storage and permissions. A folder replaces only its files, such as the data folder of the site\'s desktop app; browser storage from another app is not imported.')
  })
})

describe('archiveReplaceQuestion', () => {
  const archive = { fileName: 'site-2026-10-26.orivon-site.zip', files: 214, fileBytes: 12_994_000, storage: { cookies: 3, databases: 1, localStorageItems: 40 }, exportedAt: '2026-10-26T12:00:00Z' }

  it('warns, and says what the export holds: file name, files, storage and date', () => {
    const spec = archiveReplaceQuestion('site.example', archive)
    expect(spec).toMatchObject({ warning: true, title: 'Replace what site.example keeps?', message: 'Its files and browser storage are replaced by the ones in this export. What it keeps now is lost.', buttons: ['Replace', 'Cancel'], cancelId: 1, guarded: [0] })
    expect(spec.detail).toBe('site-2026-10-26.orivon-site.zip\nFiles: 214 (12 MB)\nBrowser storage: 3 cookies, 1 database, 40 items\nExported 26 October 2026')
  })

  it('says when the export has no storage, and leaves out a date that is not one', () => {
    const spec = archiveReplaceQuestion('site.example', { ...archive, storage: null, exportedAt: 'yesterday' })
    expect(spec.detail).toBe('site-2026-10-26.orivon-site.zip\nFiles: 214 (12 MB)\nBrowser storage: not in this export')
  })
})

describe('permissionsQuestion', () => {
  const rows = [{ capability: 'fs', message: 'Keep files', warning: false, risk: 'medium' as const }, { capability: 'net.connect', message: 'Connect to a.example', warning: true, risk: 'low' as const }]

  it('shows each row\'s level, starts a high or severe one off, and asks for a second press while one is switched on', () => {
    const risky = [...rows, { capability: 'run', message: 'Run programs', warning: true, risk: 'severe' as const }, { capability: 'net', message: 'Reach any address', warning: true, risk: 'high' as const, detail: 'Every host.' }]
    const spec = permissionsQuestion('site.example', { rows: risky, notOffered: 0, linkSchemes: [] })
    expect(spec.choices?.map((choice) => [choice.id, choice.risk, choice.on])).toEqual([['fs', 'medium', true], ['net.connect', 'low', true], ['run', 'severe', false], ['net', 'high', false]])
    expect(spec.choices?.at(-1)?.detail).toBe('Every host.')
    expect(spec.doublePressWhenRisky).toEqual([0])
  })

  it('has one switch per row and is in the warning style when a row warns', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 0, linkSchemes: [] })
    expect(spec).toMatchObject({ kind: 'consent', warning: true, title: 'site.example', message: 'Give site.example the permissions this export lists?', buttons: ['Give', 'Not now'], cancelId: 1 })
    expect(spec.choices).toEqual([
      { id: 'fs', icon: 'fs', message: 'Keep files', warning: false, risk: 'medium', on: true },
      { id: 'net.connect', icon: 'net.connect', message: 'Connect to a.example', warning: true, risk: 'low', on: true }
    ])
    expect(spec.detail).toBeUndefined()
    expect(permissionsQuestion('site.example', { rows: rows.slice(0, 1), notOffered: 0, linkSchemes: [] }).warning).toBe(false)
  })

  it('says what is not offered and what is not restored', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 2, linkSchemes: ['magnet', 'ipfs'] })
    expect(spec.detail).toBe('Not offered: 2 permissions this version does not ask for.\nNot restored: the kinds of link it opened (magnet, ipfs); it asks again when it needs them.')
  })
})

const group = (id: string, risk: number, over: Partial<PlanGroup> = {}): PlanGroup => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false, ...over })
const planCode = (code: string, groups: PlanGroup[], over: Partial<PlanCode> = {}): PlanCode => ({ code, known: groups.length > 0, groups, declined: false, ...over })
const planOf = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: 'https://site.example', codes, unasked: true })
const SCORE: CodeFacts = { title: 'Web3 Score', icon: 'code-score', learns: { read: 'the sites you ask about' }, answeredBy: {} }
const NET: CodeFacts = { title: 'Ethereum network', icon: 'code-network', learns: { read: 'the addresses you ask about', broadcast: 'the transactions you send' }, answeredBy: {} }
const facts = (code: string): CodeFacts | undefined => ({ WEB3_SCORE_0_1: SCORE, ETH_NET_0_1: NET })[code]

describe('archivedCodeOffer', () => {
  const archived = [{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }]

  it('has a row per archived group the registry describes, with the words of the code prompt and its risk, each on, the broadest first', () => {
    const offer = archivedCodeOffer(archived, planOf(planCode('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)]), planCode('WEB3_SCORE_0_1', [group('read', 3)])), facts, 30)
    expect(offer.choices).toMatchObject([
      { id: 'r0', icon: 'code-network', message: 'words of broadcast', tag: 'ETH_NET_0_1', risk: 'high', on: true },
      { id: 'r1', icon: 'code-network', message: 'words of read', tag: 'ETH_NET_0_1', risk: 'low', on: true },
      { id: 'r2', icon: 'code-score', message: 'words of read', tag: 'WEB3_SCORE_0_1', risk: 'low', on: true }
    ])
    expect(offer.rows).toEqual([{ code: 'ETH_NET_0_1', group: 'broadcast' }, { code: 'ETH_NET_0_1', group: 'read' }, { code: 'WEB3_SCORE_0_1', group: 'read' }])
    expect(offer.undescribed).toEqual([])
  })

  it('offers only the groups the archive held, never more of the code than it had', () => {
    const offer = archivedCodeOffer([{ code: 'ETH_NET_0_1', groups: ['read'] }], planOf(planCode('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)])), facts, 30)
    expect(offer.rows).toEqual([{ code: 'ETH_NET_0_1', group: 'read' }])
  })

  it('leaves out a group the site holds already, and a code with nothing left to give', () => {
    const offer = archivedCodeOffer(archived, planOf(planCode('ETH_NET_0_1', [group('read', 2, { alreadyGranted: true }), group('broadcast', 8)]), planCode('WEB3_SCORE_0_1', [group('read', 3, { alreadyGranted: true })])), facts, 30)
    expect(offer.rows).toEqual([{ code: 'ETH_NET_0_1', group: 'broadcast' }])
    expect(offer.undescribed).toEqual([])
  })

  it('names a code the registry does not describe, a code it describes none of the archived groups of and one with no facts, and offers no row for them', () => {
    const offer = archivedCodeOffer(
      [{ code: 'WIDGET_0_1', groups: ['draw'] }, { code: 'ETH_NET_0_1', groups: ['sign'] }, { code: 'IPFS_0_1', groups: ['get'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }],
      planOf(planCode('WIDGET_0_1', []), planCode('ETH_NET_0_1', [group('read', 2)]), planCode('IPFS_0_1', [group('get', 2)]), planCode('WEB3_SCORE_0_1', [group('read', 3)])), facts, 30)
    expect(offer.undescribed).toEqual(['WIDGET_0_1', 'ETH_NET_0_1', 'IPFS_0_1'])
    expect(offer.rows).toEqual([{ code: 'WEB3_SCORE_0_1', group: 'read' }])
  })

  it('offers a code whose Not now it has ended, because pressing Give is a new answer', () => {
    const offer = archivedCodeOffer(archived, planOf(planCode('WEB3_SCORE_0_1', [group('read', 3)], { declined: true })), facts, 30)
    expect(offer.rows).toEqual([{ code: 'WEB3_SCORE_0_1', group: 'read' }])
  })

  it('never shows a high level lower than the table has it, whatever the score of the site', () => {
    const offer = archivedCodeOffer([{ code: 'ETH_NET_0_1', groups: ['broadcast'] }], planOf(planCode('ETH_NET_0_1', [group('broadcast', 8)])), facts, 30)
    expect(offer.choices[0]?.risk).toBe('high')
  })

  it('keeps to the room the question has for rows', () => {
    const offer = archivedCodeOffer(archived, planOf(planCode('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)]), planCode('WEB3_SCORE_0_1', [group('read', 3)])), facts, 2)
    expect(offer.rows).toHaveLength(2)
    expect(offer.choices).toHaveLength(2)
  })
})

describe('permissionsQuestion with code grants', () => {
  const rows = [{ capability: 'fs', message: 'Keep files', warning: false, risk: 'medium' as const }]
  const offer = archivedCodeOffer([{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }], planOf(planCode('ETH_NET_0_1', [group('read', 2), group('broadcast', 8)])), facts, 29)

  it('puts the code rows after the capability rows, and makes Give a double press while a red row is on', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 0, linkSchemes: [], codeChoices: offer.choices, undescribedCodes: [] })
    expect(spec.choices?.map((choice) => choice.id)).toEqual(['fs', 'r0', 'r1'])
    expect(spec.doublePressWhenRisky).toEqual([0])
    const normalised = normaliseSpec(spec)
    expect(normalised.choices?.[1]).toMatchObject({ risk: 'high', tag: 'ETH_NET_0_1' })
  })

  it('starts a red code row off as it does a red capability row', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 0, linkSchemes: [], codeChoices: offer.choices })
    expect(spec.choices?.filter((choice) => choice.risk === 'high').map((choice) => choice.on)).toEqual([false])
  })

  it('lists the codes it cannot describe, dimly, under the message', () => {
    const spec = permissionsQuestion('site.example', { rows, notOffered: 1, linkSchemes: [], codeChoices: [], undescribedCodes: ['WIDGET_0_1', 'ETH_NET_0_2'] })
    expect(spec.detail).toBe('Not offered: 1 permission this version does not ask for.\nWIDGET_0_1 · not described by this browser\nETH_NET_0_2 · not described by this browser')
  })

  it('names at most a few codes it cannot describe and counts the rest', () => {
    const many = Array.from({ length: 9 }, (_, index) => `CODE${String(index)}_0_1`)
    const lines = (permissionsQuestion('site.example', { rows, notOffered: 0, linkSchemes: [], undescribedCodes: many }).detail ?? '').split('\n')
    expect(lines).toEqual([...many.slice(0, 5).map((code) => `${code} · not described by this browser`), '4 more · not described by this browser'])
  })
})
