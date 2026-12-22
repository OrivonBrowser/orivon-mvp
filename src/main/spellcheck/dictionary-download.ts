// When Chromium may fetch a spelling dictionary. Every session fetches the language it lacks as it is made, whether or
// not spell checking is on, so at a start several sessions fetch the same file beside the first page. Until a fetch is
// allowed the download address is one that reaches nothing; then one session fetches, and the others read its file.
// Tied to Electron through the sessions it is handed. macOS checks spelling itself, with no language to reload.

/** Where Chromium fetches dictionaries from unless it is told another place. */
export const DICTIONARY_HOST = 'https://redirector.gvt1.com/edgedl/chrome/dict/'
/** Fails at once, with nothing sent. The address is Chromium's one for all sessions. */
export const HELD_ADDRESS = 'file:///orivon-holds-the-dictionary/'

export interface DictionarySession {
  getSpellCheckerLanguages: () => string[]
  setSpellCheckerLanguages: (languages: string[]) => void
  setSpellCheckerDictionaryDownloadURL: (url: string) => void
  once: (event: 'spellcheck-dictionary-initialized' | 'spellcheck-dictionary-download-failure', listener: () => void) => unknown
}

/** Makes a session look for its dictionaries again. A session with no language has none to look for and keeps none. */
function reload (session: DictionarySession): void {
  const languages = session.getSpellCheckerLanguages()
  if (languages.length === 0) return
  session.setSpellCheckerLanguages([])
  session.setSpellCheckerLanguages(languages)
}

export class DictionaryDownload {
  private readonly sessions = new Set<DictionarySession>()
  private allowed = false

  constructor (private readonly host: string = DICTIONARY_HOST) {}

  /** Call as the session is made, before it has asked for anything. */
  add (session: DictionarySession): void {
    this.sessions.add(session)
    if (!this.allowed) session.setSpellCheckerDictionaryDownloadURL(HELD_ADDRESS)
  }

  /** Fetches what is missing, once. A fetch that fails is tried again the next time this is called. */
  allow (): void {
    const [first, ...others] = [...this.sessions].filter((session) => session.getSpellCheckerLanguages().length > 0)
    if (this.allowed || first === undefined) return
    this.allowed = true
    first.setSpellCheckerDictionaryDownloadURL(this.host)
    first.once('spellcheck-dictionary-initialized', () => { for (const session of others) reload(session) })
    first.once('spellcheck-dictionary-download-failure', () => { this.hold() })
    reload(first)
  }

  /** No session fetches anything from here on. */
  hold (): void {
    this.allowed = false
    const [any] = this.sessions
    any?.setSpellCheckerDictionaryDownloadURL(HELD_ADDRESS)
  }
}
