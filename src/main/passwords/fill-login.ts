// Puts a chosen account, or a generated password, into the page a person is looking at. Both run only
// from a choice made in Orivon's own chooser, and both hand the page its values only if the page is still
// at the origin the login belongs to when the message is sent: the password is read from its vault Account
// asynchronously, and a page that navigated meanwhile receives nothing.
import type { WebContents } from 'electron'
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import { fillFrame } from './form-watch-ipc.js'
import type { PasswordCode } from './password-code.js'

type Send = typeof fillFrame

/**
 * Fills the login `id` of the vault Account `accountId`, saved for the tab's current origin, into its top frame. The
 * origin is read from the page here, never taken from the request, and the Account refuses a login saved under another
 * one. False when the login is not this page's, has no password, or the page moved.
 */
export async function fillLogin (contents: WebContents, code: Pick<PasswordCode, 'reveal'>, accountId: string, id: string, send: Send = fillFrame): Promise<boolean> {
  if (contents.isDestroyed()) return false
  const origin = originFromSenderFrame(contents.mainFrame)
  if (origin === null) return false
  const login = await code.reveal(accountId, origin, id)
  if (login === null) return false
  return send(contents, origin, { type: 'fill', username: login.username, password: login.password, both: false })
}

/** Fills `password` into every password field of the focused sign-up form, while the page is still at `origin`. */
export function fillGenerated (contents: WebContents, origin: string, password: string, send: Send = fillFrame): boolean {
  return send(contents, origin, { type: 'fill', username: null, password, both: true })
}

/** The line a bug report shows of what a fill did to the page: how many boxes, never a value and never the site. */
export function fillTrace (outcome: { boxes: number, username: boolean }): { level: 'info' | 'warn', text: string } {
  if (outcome.boxes === 0) return { level: 'warn', text: '[passwords] a fill reached a page that had no password box to put it in' }
  const boxes = `${String(outcome.boxes)} password box${outcome.boxes === 1 ? '' : 'es'}`
  return { level: 'info', text: `[passwords] a fill reached the page: ${boxes}${outcome.username ? ' and its account box' : ''}` }
}
