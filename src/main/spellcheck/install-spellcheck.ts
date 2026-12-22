// Spell checking on every tab's session, from the `spellcheck.enabled` setting, and when its dictionary is fetched.
// A tab is known to be one only once its window has registered it, which is
// after its webContents exists, so the session is claimed at the first load event.
import type { App, Session, WebContents } from 'electron'
import { DICTIONARY_HOST, DictionaryDownload } from './dictionary-download.js'
import { DictionaryMoment } from './dictionary-moment.js'
import type { SettingsStore } from '../settings/settings-store.js'
import type { WindowRegistry } from '../shell/window-registry.js'
import { SpellcheckSessions } from './spellcheck.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined

/** A test build may name its own dictionary server, so no test asks Google's. */
function dictionaryHost (): string {
  if (typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true) return process.env['ORIVON_TEST_DICTIONARY_URL'] ?? DICTIONARY_HOST
  return DICTIONARY_HOST
}

/** Call before the first session is made: one made earlier has already asked for its dictionary. */
export function holdDictionaries (app: Pick<App, 'on'>): DictionaryDownload {
  const download = new DictionaryDownload(dictionaryHost())
  app.on('session-created', (session) => { download.add(session) })
  return download
}

type Claimable = Pick<WebContents, 'on' | 'removeListener' | 'isDestroyed'> & { readonly session: Pick<Session, 'setSpellCheckerEnabled'> }

/** Tracks `contents`' session once `isTab` says it is a tab; listens until then. */
export function claimTabSession (contents: Claimable, isTab: () => boolean, sessions: SpellcheckSessions, claimed: () => void = () => {}): void {
  const claim = (): void => {
    if (contents.isDestroyed() || !isTab()) return
    contents.removeListener('did-start-loading', claim)
    contents.removeListener('dom-ready', claim)
    contents.removeListener('did-finish-load', claim)
    sessions.track(contents.session)
    claimed()
  }
  contents.on('did-start-loading', claim)
  contents.on('dom-ready', claim)
  contents.on('did-finish-load', claim)
}

export function installSpellcheck (app: Pick<App, 'on'>, windows: WindowRegistry, settings: SettingsStore, download: DictionaryDownload): void {
  const on = (): boolean => settings.get('spellcheck.enabled')
  const sessions = new SpellcheckSessions(on)
  const moment = new DictionaryMoment(() => { if (on()) download.allow() })
  settings.onChange(({ key }) => {
    if (key !== 'spellcheck.enabled') return
    sessions.refresh()
    if (!on()) download.hold()
    else if (moment.hasCome) download.allow()
  })
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    claimTabSession(contents, () => windows.findTab(contents) !== null, sessions, () => { moment.watch(contents) })
  })
}
