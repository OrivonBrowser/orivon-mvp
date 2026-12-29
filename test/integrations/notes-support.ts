// What the specs of an integration's groups share: a launch of the shell over the site of test/apps/integrations/notes-site/ with its standard
// and its page installed as integrations, the scribe among them, which may use the standard, and the record that page keeps of every call it
// was asked (the proof that the browser did or did not send a call there). The scribe's own calls are made through the host seam.
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { NOTES_SITE, notesSiteBundle } from '../apps/integrations/notes-site/site.mjs'
import { seam } from './install-seam-support.js'

const ORIGIN = `https://${NOTES_SITE}`
export const SCRIBE_ID = `${ORIGIN}#scribe`
export const SCRIBE = integrationPrincipal(ORIGIN, 'scribe') ?? ''
const NOTES = integrationPrincipal(ORIGIN, 'notes') ?? ''

/** What the scribe's page came to for one call: its value, or the code of the refusal. */
export type ScribeOutcome = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string }

export interface NotesRun {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** The functions the page that answers the notes was asked, in order. */
  asked: () => Promise<string[]>
  reset: () => Promise<void>
  /** The scribe asks for the notes afresh and calls `fn`. */
  call: (fn: 'list' | 'add') => Promise<ScribeOutcome>
  /** The scribe keeps the handle it is given and says the functions it has. */
  hold: () => Promise<string[]>
  /** The scribe calls `fn` on the handle it kept. */
  held: (fn: 'list' | 'add') => Promise<ScribeOutcome>
  close: () => Promise<void>
}

/** Launches the shell, installs the site's standards and pages, and starts the two hosts. */
export async function launchNotes (): Promise<NotesRun> {
  const rig = await startRig({ v1: await withDeclaredTree(notesSiteBundle()) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [NOTES_SITE]: 'v1' }, owners: ownedByPublisher(NOTES_SITE) })
    // A network node may use only a code whose definition the browser holds, so each standard goes in before the page that answers it.
    for (const id of ['notes-standard', 'notes', 'scribe-standard', 'scribe']) {
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, [id])
      if (installed.outcome !== 'installed') throw new Error(`${id} was not installed: ${JSON.stringify(installed)}`)
    }
    for (const principal of [NOTES, SCRIBE]) {
      const started = await seam<{ ok: boolean, reason?: string, detail?: string }>(app, 'start', principal)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
    }
  } catch (error) {
    if (app !== undefined) await closeElectron(app)
    await rig.close()
    throw error
  }
  const running = app
  return {
    app: running,
    chrome: findChrome(running),
    asked: async () => (await seam<{ asked: string[] }>(running, 'call', NOTES, 'notesState')).asked,
    reset: async () => { await seam(running, 'call', NOTES, 'resetNotesState') },
    call: async (fn) => await seam<ScribeOutcome>(running, 'call', SCRIBE, 'scribeCall', fn),
    hold: async () => await seam<string[]>(running, 'call', SCRIBE, 'scribeHold'),
    held: async (fn) => await seam<ScribeOutcome>(running, 'call', SCRIBE, 'scribeHeld', fn),
    close: async () => {
      await closeElectron(running)
      await rig.close()
    }
  }
}
