// The "Clear browsing data" block: what to forget, how far back for history,
// and one button that asks twice. The storage of Web3sites kept offline is a separate box with
// its consequence written beside it, and is never on unless chosen.
//
// The checkboxes and the range read from, and write to, `selection` below --
// a module-level object outside `renderClearData`, the same idiom
// ../profiles/main.ts's `newName`/`newColor` already use -- rather than a
// plain local variable, because a push (privacy.changed; clearing history is
// itself one, landing back on this same tab) can redraw the whole section at
// any time. A local variable would reset to the defaults on every redraw,
// silently discarding whatever the person had chosen a moment before.
import type { SiteDataPart } from './site-data/site-data-part.js'
import type { ClearRequest, ClearStep, HistoryRange } from '../../../main/privacy/clear-data.js'
import { h } from '../shared/dom.js'
import { armEnded } from '../shared/armed.js'
import { eitherWords } from './profile-words.js'
import type { SettingsState } from './state.js'
import type { ClearOutcome } from './privacy-state.js'

/** The name a name's records are asked for by: "name" alone while the profile holds no resolver, else the domains its resolvers resolve (".alpha or .beta name"). */
const nameWords = (domains: readonly string[]): string => domains.length === 0 ? 'name' : `${eitherWords(domains)} name`

/** What the Cached files option says it removes, and what it leaves: a site published from this computer goes offline, and the addresses made for it stay. */
export const cachedFilesHelp = (domains: readonly string[] = []): string => `Pages and images kept to load sites faster, the files of sites you kept on this computer (a site you published goes offline until you publish it again), and which network each ${nameWords(domains)} was last found on. The addresses you made for published sites are not removed. What an integration kept for the sites you visited is dropped by the integration itself, when it next runs if it is off. Always for all time.`

/** What the Browsing history option says beyond history: clearing all time also forgets where each name was found, and the choices kept per site. */
export const historyHelp = (domains: readonly string[] = []): string => `Clearing all time also forgets which network each ${nameWords(domains)} was last found on. It also forgets, for each site, where you chose to load it from, the integrations you let it run for itself and which new versions of them you turned down.`

const RANGES: ReadonlyArray<readonly [HistoryRange, string]> = [
  ['hour', 'The last hour'],
  ['day', 'The last 24 hours'],
  ['week', 'The last 7 days'],
  ['all', 'All time']
]

/** The words of each store that can fail to clear: every step has some, so a failure never reads as a name of the code. */
const failedWords = (domains: readonly string[]): Readonly<Record<string, string> & Record<ClearStep, string>> => ({
  history: 'history',
  siteData: 'cookies and site data',
  cache: 'cached files',
  nameSchemes: `which network each ${nameWords(domains)} was found on`,
  nodeData: 'the files your nodes kept of the sites you opened',
  nameLookups: 'the addresses looked up for sites',
  icons: 'the icons of sites',
  earnedLevels: 'the Website levels sites earned',
  tunnelSignIns: 'the sign-ins copied into tunnel profiles',
  zoomLevels: 'saved zoom levels',
  siteSettings: 'site settings',
  loadChoices: 'where each site loads from',
  onTheFly: 'the integrations sites run for themselves',
  keptVersions: 'which new versions of a site\'s integrations you turned down',
  codeGrants: 'what sites may use from your browser',
  walletConnections: 'which sites are connected to your wallet and the addresses they were given',
  walletConnectionsBlocked: 'which sites are connected to your wallet and the addresses they were given: Orivon could not read the file that holds them, so set it aside under Wallet > Connections and clear again',
  accountSpecificGrants: 'what the integrations sites run for themselves may use of your account',
  declinedApps: 'the sites whose first question you closed',
  crashPages: 'the page addresses in crash records',
  appData: 'data of Web3sites kept offline'
})

/** A clear of a store of choices that finished its own work and left a forget it owes unfinished, by the name the main side gives it: what was cleared, and the files the way out moves. */
const STUCK_WORDS: Readonly<Record<string, { readonly cleared: string, readonly files: string }>> = {
  loadChoicesStuck: { cleared: 'where each site loads from', files: 'load-choices.json and load-choices-owed.json' },
  onTheFlyStuck: { cleared: 'the integrations sites run for themselves', files: 'on-the-fly.json and on-the-fly-owed.json' }
}

const stuckWords = (name: string): string => {
  const stuck = STUCK_WORDS[name]
  return stuck === undefined ? '' : `Cleared ${stuck.cleared}, but a forget written down earlier could not be finished, so a choice for a site may still be refused. Restart Orivon; if this stays, move ${stuck.files} out of your profile folder.`
}

/** What was written down to be cleared at the first start that can, by the name the main side gives it. */
const OWED_WORDS: Readonly<Record<string, string>> = {
  loadChoices: 'where each site loads from',
  onTheFly: 'the integrations sites run for themselves',
  walletConnections: 'which sites are connected to your wallet (the addresses they were given are already forgotten)',
  accountSpecificGrants: 'what the integrations sites run for themselves may use of your account'
}

interface Selection {
  historyChecked: boolean
  range: HistoryRange
  siteData: boolean
  cache: boolean
  zoomLevels: boolean
  siteSettings: boolean
  appData: boolean
}

const selection: Selection = { historyChecked: true, range: 'day', siteData: false, cache: false, zoomLevels: false, siteSettings: false, appData: false }

const writtenDown = (names: readonly string[]): string => `Written down to be cleared at the first start that can read the file that holds them: ${names.map((name) => OWED_WORDS[name] ?? name).join(', ')}.`

/** What a clear says it did; `domains` are the ones the profile's name resolvers resolve, which name what a failed forget of the names' networks was about. */
export function clearWords (outcome: ClearOutcome | null, domains: readonly string[] = []): string {
  if (outcome === null) return ''
  switch (outcome.kind) {
    case 'nothing-chosen': return 'Choose what to clear.'
    case 'refused': return 'That could not be cleared.'
    case 'ok': return 'Cleared.'
    case 'owed': return `Cleared. ${writtenDown(outcome.names)}`
    case 'failed': {
      const failed = outcome.names.filter((name) => STUCK_WORDS[name] === undefined)
      const sentences = [...failed.length === 0 ? [] : [`Could not clear ${failed.map((name) => failedWords(domains)[name] ?? name).join(', ')}.`], ...outcome.names.filter((name) => STUCK_WORDS[name] !== undefined).map(stuckWords), ...outcome.owed === undefined ? [] : [writtenDown(outcome.owed)]]
      return sentences.join(' ')
    }
  }
}

function option (label: string, help: string | null, checked: boolean, onToggle: (checked: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', checked })
  input.addEventListener('change', () => { onToggle(input.checked) })
  return h('label', { className: 'clear-option' }, input, h('span', null, h('span', { textContent: label }), help === null ? null : h('span', { className: 'muted block', textContent: help })))
}

export function renderClearData (state: SettingsState): HTMLElement {
  const { domains } = state.profile.words
  const history = option('Browsing history', historyHelp(domains), selection.historyChecked, (checked) => { selection.historyChecked = checked })
  const range = h('select', { className: 'select' })
  for (const [value, label] of RANGES) range.append(h('option', { value, textContent: label }))
  range.value = selection.range
  range.addEventListener('change', () => { selection.range = range.value as HistoryRange })
  range.setAttribute('aria-label', 'How far back to clear history')
  const siteData = option('Cookies and site data', 'Signs you out of websites and removes what they stored in this browser. What Web3sites kept offline keep has an option of its own. Always for all time.', selection.siteData, (checked) => { selection.siteData = checked })
  const cache = option('Cached files', cachedFilesHelp(domains), selection.cache, (checked) => { selection.cache = checked })
  const zoom = option('Saved zoom levels', null, selection.zoomLevels, (checked) => { selection.zoomLevels = checked })
  const siteSettings = option('Site settings and permissions', 'Forgets what you allowed or blocked for each site, what sites may use from the browser, which sites are connected to your wallet or switched off from it, and the separate addresses they were given.', selection.siteSettings, (checked) => { selection.siteSettings = checked })
  const appData = option('Data of Web3sites kept offline', 'What Web3sites kept offline keep in the browser, such as a signed-in session or a local database. It cannot be undone. Files a Web3site saved in its own folder are not removed.', selection.appData, (checked) => { selection.appData = checked })
  appData.classList.add('danger-option')
  const result = h('p', { className: 'muted', role: 'status', textContent: clearWords(state.privacy.lastClear, domains) })
  const button = h('button', { className: 'btn danger', type: 'button', textContent: 'Clear data' })

  let disarm: ReturnType<typeof setTimeout> | undefined
  const rearm = (): void => {
    if (disarm !== undefined) clearTimeout(disarm)
    disarm = undefined
    button.textContent = 'Clear data'
    button.classList.remove('armed')
    // A redraw held back while this button was armed (settings/main.ts's own
    // render gate) is not lost: this ends whether the confirm window timed
    // out or the second click just ran, either way telling it to check again.
    armEnded()
  }
  const request = (): ClearRequest => ({
    history: selection.historyChecked ? selection.range : 'none',
    siteData: selection.siteData,
    cache: selection.cache,
    zoomLevels: selection.zoomLevels,
    siteSettings: selection.siteSettings,
    appData: selection.appData
  })
  button.addEventListener('click', () => {
    const chosen = request()
    if (chosen.history === 'none' && !chosen.siteData && !chosen.cache && !chosen.zoomLevels && !chosen.siteSettings && !chosen.appData) {
      state.privacy.nothingChosen()
      return
    }
    if (disarm === undefined) {
      button.textContent = 'Click again to clear'
      button.classList.add('armed')
      disarm = setTimeout(rearm, 4000)
      return
    }
    rearm()
    void state.privacy.clear(chosen).then(() => {
      // The "Sites that store data" list and its total read what was just deleted: they are read again.
      if (chosen.siteData || chosen.cache) void state.part<SiteDataPart>('siteData').reload()
    })
  })

  return h('div', { className: 'clear-data' },
    h('div', { className: 'clear-history' }, history, range),
    siteData, cache, zoom, siteSettings, appData,
    h('div', { className: 'clear-actions' }, button, result))
}
