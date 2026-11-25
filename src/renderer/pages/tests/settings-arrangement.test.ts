import { describe, expect, it } from 'vitest'
import type { Row, Section } from '../settings/model.js'
import { groupLabelFor, NAV_ICON } from '../settings/nav.js'
import { sectionFor } from '../settings/router.js'
import { searchRows } from '../settings/search.js'
import { sectionsFor } from '../settings/sections/index.js'
import { SettingsState } from '../settings/state.js'
import type { OrivonInternal } from '../shared/bridge.js'

const state = new SettingsState({ request: async () => undefined, onEvent: () => () => {} } as unknown as OrivonInternal)
const sections = sectionsFor(state)
const byId = (id: string): Section => sections.find((section) => section.id === id) as Section

/** The groups of a section's rows, in the order the page draws their headings. */
const groupsOf = (section: Section): string[] => section.rows.map((row) => row.group ?? '').filter((group, at, all) => group !== all[at - 1])
const idsOf = (section: Section): string[] => section.rows.map((row) => row.id)
const labelsDrawn = (): Array<string | null> => sections.map((section, at) => groupLabelFor(section, sections[at - 1]))

describe('the sections of Settings and the sidebar groups they fall under', () => {
  it('lists Browsing, then Privacy and owning in the owner\'s order (Addresses has no rows yet and is not listed), then Advanced', () => {
    expect(sections.map((section) => section.id)).toEqual([
      'appearance', 'search', 'default-browser', 'behavior', 'downloads',
      'integrations', 'apps', 'tunnels', 'privacy', 'profiles', 'passwords', 'web3', 'sites',
      'performance', 'shortcuts', 'developer', 'about', 'report'
    ])
    expect(labelsDrawn().filter((label) => label !== null)).toEqual(['Browsing', 'Privacy and owning', 'Advanced'])
    expect(labelsDrawn().indexOf('Privacy and owning')).toBe(sections.findIndex((section) => section.id === 'integrations'))
    expect(labelsDrawn().indexOf('Advanced')).toBe(sections.findIndex((section) => section.id === 'performance'))
  })

  it('names the sections the group holds by the words the owner used', () => {
    expect(sections.filter((section) => ['integrations', 'apps', 'tunnels', 'privacy', 'profiles', 'passwords', 'web3'].includes(section.id)).map((section) => section.title))
      .toEqual(['Integrations', 'Web3sites', 'Tunnels', 'Privacy and data', 'Profiles', 'Passwords', 'Web3'])
  })

  it('draws an icon for every section, and none of the sections that were folded into Behavior and Appearance', () => {
    expect(sections.filter((section) => typeof NAV_ICON[section.id] !== 'function')).toEqual([])
    for (const gone of ['startup', 'accessibility', 'tabs', 'content']) {
      expect(sections.map((section) => section.id)).not.toContain(gone)
      expect(NAV_ICON[gone]).toBeUndefined()
    }
  })
})

describe('Behavior', () => {
  it('holds the rows of On start-up, Accessibility and Tabs and windows, each under a heading, in that order', () => {
    const behavior = byId('behavior')
    expect(behavior.title).toBe('Behavior')
    expect(groupsOf(behavior)).toEqual(['On start-up', 'Home page', 'Accessibility', 'Tabs and windows'])
    expect(idsOf(behavior)).toEqual(['startup-mode', 'startup-pages', 'home-url', 'home-button', 'caret-browsing', 'caret-ask', 'pane-keys', 'last-tab-closed'])
    expect(behavior.rows.filter((row) => row.group === undefined)).toEqual([])
  })

  it('moves each setting with its row: the keys are the ones the rows had', () => {
    const keys = byId('behavior').rows.map((row) => (row.control as { key?: string }).key)
    expect(keys).toEqual(['startup.mode', 'startup.pages', 'home.url', 'toolbar.home', 'accessibility.caretBrowsing', 'accessibility.caretAsk', undefined, 'tabs.lastTabClosed'])
  })
})

describe('Appearance after Page content went', () => {
  it('holds the spelling row under a heading of its own, and the Reader view rows beside it', () => {
    const appearance = byId('appearance')
    expect(groupsOf(appearance).slice(-2)).toEqual(['Reader view', 'Spelling'])
    const spelling = appearance.rows.filter((row) => row.group === 'Spelling')
    expect(spelling.map((row) => row.id)).toEqual(['spellcheck'])
    expect((spelling[0] as Row).control).toMatchObject({ type: 'toggle', key: 'spellcheck.enabled' })
    expect(appearance.rows.filter((row) => row.group === 'Reader view').map((row) => row.id)).toEqual(['reader-font', 'reader-size', 'reader-theme'])
  })
})

describe('the old addresses', () => {
  it.each([
    ['startup', 'behavior', 'On start-up'],
    ['accessibility', 'behavior', 'Accessibility'],
    ['tabs', 'behavior', 'Tabs and windows'],
    ['content', 'appearance', 'Spelling']
  ])('%s opens %s at the heading %s, which a row of the section really sits under', (old, id, group) => {
    const found = sectionFor(old, sections)
    expect(found?.section.id).toBe(id)
    expect(found?.group).toBe(group)
    expect(found?.section.rows.some((row) => row.group === group)).toBe(true)
  })
})

describe('Settings\' search after the move', () => {
  const find = (text: string): Array<[string, string]> => searchRows(sections, text, () => true).map((hit) => [hit.section.id, hit.row.id])

  it.each([
    ['spell', 'appearance', 'spellcheck'],
    ['reader', 'appearance', 'reader-font'],
    ['caret', 'behavior', 'caret-browsing'],
    ['f6', 'behavior', 'pane-keys'],
    ['when I close the last tab', 'behavior', 'last-tab-closed'],
    ['homepage', 'behavior', 'home-url'],
    ['restore', 'behavior', 'startup-mode']
  ])('finds %j in %s as %s', (text, section, row) => {
    expect(find(text)).toContainEqual([section, row])
  })

  it('finds a moved row by the name of the section it now sits in', () => {
    expect(find('behavior').map(([section]) => section)).toContain('behavior')
  })
})
