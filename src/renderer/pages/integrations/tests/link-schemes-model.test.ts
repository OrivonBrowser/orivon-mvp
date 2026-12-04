import { describe, expect, it } from 'vitest'
import { ASK_EACH_TIME, DONT_OPEN_THROUGH_ORIVON, PAYMENT_SHEET_NAME, ROUTED_SCHEMES } from '../../../../main/integrations/builtins/link-schemes.js'
import { CHOICE_IDS, CHOICE_NAMES, chosenLine, currentChoice, defaultChoice, footWords, groupLabel, lineLabel, nextChoice, noOpenerWords, openerFor, openersOf, optionLabel, optionsOf, schemeCount, schemeLines, schemeWords } from '../link-schemes-model.js'
import type { ChoiceOption } from '../link-schemes-model.js'
import type { IntegrationGroup, IntegrationRow, Snapshot } from '../types.js'
import { SEEDBOX_ROW, choose, snapshotOf } from './link-schemes-support.js'

const lineOf = (snapshot: Snapshot, scheme: string): ReturnType<typeof schemeLines>[number] => schemeLines(snapshot).find((line) => line.scheme === scheme) as ReturnType<typeof schemeLines>[number]

describe('the words of the three choices', () => {
  it('are the names main gives the built-in rows that ask and that send links to the system, and the third is the integration that opens them', () => {
    expect(CHOICE_NAMES.ask).toBe(ASK_EACH_TIME)
    expect(CHOICE_NAMES.system).toBe(DONT_OPEN_THROUGH_ORIVON)
    expect(CHOICE_NAMES.orivon).toBe('Open through Orivon')
    expect(CHOICE_IDS).toEqual(['ask', 'orivon', 'system'])
  })
})

describe('the schemes of the page, read from what main sends', () => {
  it('are one line for each scheme main lists, in its order, each with the choice its links have', () => {
    const snapshot = snapshotOf()
    expect(schemeLines(snapshot).map((line) => [line.scheme, line.label, line.choice])).toEqual(ROUTED_SCHEMES.map((scheme) => [scheme, `${scheme}:`, scheme === 'bitcoin' ? 'orivon' : 'ask']))
    expect(schemeCount(snapshot)).toBe(ROUTED_SCHEMES.length)
  })

  it('count schemes, not the rows each holds (two built-in ones, and more for a scheme an integration serves)', () => {
    const snapshot = snapshotOf()
    expect(snapshot.rows.filter((row) => row.type === 'link-scheme').length).toBeGreaterThan(schemeCount(snapshot))
  })

  it('follow a choice main made: Open through Orivon on an installed integration, and the system\'s app', () => {
    const named = snapshotOf([choose('magnet', 'orivon', SEEDBOX_ROW), choose('nostr', 'system')])
    expect(lineOf(named, 'magnet').choice).toBe('orivon')
    expect(lineOf(named, 'nostr').choice).toBe('system')
    expect(lineOf(named, 'mailto').choice).toBe('ask')
  })

  it('choose the scheme the address names, the first when it names none or one that is gone', () => {
    const lines = schemeLines(snapshotOf())
    expect(chosenLine(lines, 'nostr')?.scheme).toBe('nostr')
    expect(chosenLine(lines, undefined)?.scheme).toBe('magnet')
    expect(chosenLine(lines, 'gone')?.scheme).toBe('magnet')
    expect(chosenLine([], 'magnet')).toBeUndefined()
  })

  it('read a group main sent with no choice as asking, with nothing to open it', () => {
    const bare: IntegrationGroup = { type: 'link-scheme', key: 'x', kind: 'exclusive', keepsDefault: false, heading: 'x: links', empty: false, servedBy: [], canGoBack: false, backWords: 'Ask each time' }
    expect(currentChoice(bare)).toBe('ask')
    expect(openersOf({ rows: [], groups: [bare], gaps: [] }, bare)).toEqual([])
  })
})

describe('the integrations that open a scheme', () => {
  it('are the rows main names as openers, the browser\'s own payment sheet for bitcoin: and the installed ones for magnet:', () => {
    const snapshot = snapshotOf()
    expect(openersOf(snapshot, lineOf(snapshot, 'bitcoin').group).map((row) => row.name)).toEqual([PAYMENT_SHEET_NAME])
    expect(openersOf(snapshot, lineOf(snapshot, 'magnet').group).map((row) => row.name)).toEqual(['Torrent', 'Seedbox'])
    expect(openersOf(snapshot, lineOf(snapshot, 'nostr').group)).toEqual([])
  })

  it('open the links through the row in use when the choice is Open through Orivon, and otherwise through the first that can', () => {
    const asking = snapshotOf()
    expect(openerFor(asking, lineOf(asking, 'magnet').group)?.name).toBe('Torrent')
    const second = snapshotOf([choose('magnet', 'orivon', SEEDBOX_ROW)])
    expect(openerFor(second, lineOf(second, 'magnet').group)?.name).toBe('Seedbox')
    expect(openerFor(asking, lineOf(asking, 'nostr').group)).toBeUndefined()
  })

  it('leave out a row the page no longer holds', () => {
    const snapshot = snapshotOf()
    const without: Snapshot = { ...snapshot, rows: snapshot.rows.filter((row) => row.name !== 'Torrent') }
    expect(openersOf(without, lineOf(without, 'magnet').group).map((row) => row.name)).toEqual(['Seedbox'])
  })
})

describe('the default choice', () => {
  const row = (name: string, extra: Partial<IntegrationRow> = {}): IntegrationRow => ({ id: name, key: 'k', type: 'link-scheme', name, builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra })

  it('is what the first built-in row of the scheme stands for: asking, or the browser\'s own opener', () => {
    expect(defaultChoice([row(ASK_EACH_TIME), row(DONT_OPEN_THROUGH_ORIVON)])).toBe('ask')
    expect(defaultChoice([row(PAYMENT_SHEET_NAME), row(ASK_EACH_TIME)])).toBe('orivon')
    expect(defaultChoice([row('Torrent', { builtIn: false }), row(ASK_EACH_TIME)])).toBe('ask')
    expect(defaultChoice([row('Torrent', { builtIn: false })])).toBe('ask')
  })

  it('is marked on the option main starts a scheme with, whatever the scheme has chosen now', () => {
    const snapshot = snapshotOf([choose('magnet', 'system')])
    expect(optionsOf(snapshot, lineOf(snapshot, 'magnet')).filter((option) => option.isDefault).map((option) => option.id)).toEqual(['ask'])
    expect(optionsOf(snapshot, lineOf(snapshot, 'bitcoin')).filter((option) => option.isDefault).map((option) => option.id)).toEqual(['orivon'])
  })
})

describe('the options of a scheme', () => {
  it('are the three choices in order, with the one in use checked and what the next link does under each', () => {
    const snapshot = snapshotOf()
    const options = optionsOf(snapshot, lineOf(snapshot, 'magnet'))
    expect(options.map((option) => [option.name, option.checked, option.disabled])).toEqual([['Ask each time', true, false], ['Open through Orivon', false, false], ['Don\'t open through Orivon', false, false]])
    expect(options.map((option) => option.words)).toEqual([
      'The next magnet: link asks first, offering each site that opens such links, then Open with your system\'s app, then Cancel.',
      'The next magnet: link opens in the integration below.',
      'The next magnet: link goes straight to your system\'s app, without asking.'
    ])
  })

  it('disable Open through Orivon when nothing opens the scheme, and say so', () => {
    const snapshot = snapshotOf()
    const options = optionsOf(snapshot, lineOf(snapshot, 'nostr'))
    expect(options[1]).toMatchObject({ id: 'orivon', disabled: true, checked: false, words: 'No integration opens nostr: links yet' })
    expect(noOpenerWords('nostr:')).toBe('No integration opens nostr: links yet')
    expect(options[0]?.disabled).toBe(false)
  })

  it('check Open through Orivon for a scheme the payment sheet opens', () => {
    const snapshot = snapshotOf()
    expect(optionsOf(snapshot, lineOf(snapshot, 'bitcoin')).map((option) => option.checked)).toEqual([false, true, false])
  })

  it('check the system choice after main set it', () => {
    const snapshot = snapshotOf([choose('mailto', 'system')])
    expect(optionsOf(snapshot, lineOf(snapshot, 'mailto')).map((option) => option.checked)).toEqual([false, false, true])
  })

  it('are worded for a screen reader with the scheme and why a choice cannot be picked', () => {
    const snapshot = snapshotOf()
    const options = optionsOf(snapshot, lineOf(snapshot, 'nostr'))
    expect(options.map((option) => optionLabel('nostr:', option))).toEqual(['Ask each time for nostr:', 'Open through Orivon for nostr:, not available yet', 'Don\'t open through Orivon for nostr:'])
    expect(lineLabel(lineOf(snapshot, 'nostr'))).toBe('nostr:, Ask each time')
    expect(groupLabel('nostr:')).toBe('When a nostr: link is clicked')
  })
})

describe('the arrow keys over the choices', () => {
  const option = (id: ChoiceOption['id'], disabled = false): ChoiceOption => ({ id, name: id, words: '', checked: false, disabled, isDefault: false })
  const all = [option('ask'), option('orivon', true), option('system')]

  it('step past a choice that cannot be picked, and wrap', () => {
    expect(nextChoice(all, 0, 1)).toBe(2)
    expect(nextChoice(all, 2, 1)).toBe(0)
    expect(nextChoice(all, 0, -1)).toBe(2)
    expect(nextChoice(all, 2, -1)).toBe(0)
  })

  it('step to the next one when every choice can be picked', () => {
    const open = [option('ask'), option('orivon'), option('system')]
    expect(nextChoice(open, 0, 1)).toBe(1)
    expect(nextChoice(open, 0, -1)).toBe(2)
  })

  it('stay where they are when nothing else can be picked', () => {
    expect(nextChoice([option('ask'), option('orivon', true), option('system', true)], 0, 1)).toBe(0)
  })
})

describe('the words around a scheme', () => {
  it('say what each scheme the browser routes opens, as main sent it from the scheme\'s file, and any other by its name', () => {
    const lines = schemeLines(snapshotOf())
    expect(lines.map((line) => [line.scheme, schemeWords(line)])).toEqual([
      ['magnet', 'Links that start a file download from a peer-to-peer network.'],
      ['bitcoin', 'Links that ask for a Bitcoin payment.'],
      ['nostr', 'Links to a Nostr profile or post.'],
      ['mailto', 'Links that start an email.']
    ])
    const first = lines[0] as ReturnType<typeof schemeLines>[number]
    expect(schemeWords({ ...first, scheme: 'fixlink', group: { ...first.group, key: 'fixlink', linkChoice: { current: 'ask', openers: [] } } })).toBe('Links that begin with fixlink:')
  })

  it('say what happens to a link now, under each choice', () => {
    expect(footWords('ask')).toBe('The browser asks each time, so nothing opens until you pick.')
    expect(footWords('orivon')).toBe('The integration opens the link inside Orivon, without asking.')
    expect(footWords('system')).toBe('The link leaves Orivon and opens in your system\'s app, without asking.')
  })
})
