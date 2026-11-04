// The `share.*` commands: copy the address of a tab, or start an email about it. `tabId` names the tab the tab's own
// menu was opened on; a command from a key or the main menu acts on the tab in front.
import { originFromUrl } from '../../broker/policy/origin.js'
import { showFailure, showToast } from '../page-tools/toast.js'
import type { ExternalLinkQuestion } from '../sessions/external-links.js'
import type { QuestionTarget } from '../shell/question/ask-question.js'
import type { TabState } from '../shell/tab-types.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { addressClip } from './address-clipboard.js'
import type { AddressClip } from './address-clipboard.js'
import { mailtoFor, shareAddressFor, webLinkForTab } from './share.js'

export interface ShareDeps {
  /** Resolves once the clip is on the clipboard and rejects when it could not be written. */
  writeClipboard: (clip: AddressClip) => Promise<void>
  /** The question the page-opened external links ask: true only when the person chose to go on. */
  confirm: (where: QuestionTarget, question: ExternalLinkQuestion) => Promise<boolean>
  openExternal: (url: string) => Promise<void>
}

function tabOf (target: Pick<ShellWindow, 'tabs'>, tabId: string | undefined): TabState | undefined {
  const { tabs, activeTabId } = target.tabs.getState()
  const id = tabId ?? activeTabId
  return tabs.find((tab) => tab.id === id)
}

export async function copyLinkCommand (target: ShellWindow, deps: ShareDeps, tabId?: string): Promise<void> {
  const address = shareAddressFor(tabOf(target, tabId))
  if (address === undefined) { showToast(target, 'noAddress'); return }
  try {
    await deps.writeClipboard(addressClip(address))
    showToast(target, 'linkCopied')
  } catch (error) {
    console.error('[os] could not copy the link', error)
    showFailure(target, 'linkCopyFailed', error)
  }
}

/** Copies the https address any browser opens for the tab (`https://name.eth.limo/`), which is not the address Orivon shows and says nothing of being verified. */
export async function copyWebLinkCommand (target: ShellWindow, deps: ShareDeps, tabId?: string): Promise<void> {
  const link = webLinkForTab(tabOf(target, tabId))
  if (link === undefined) { showToast(target, 'noWebLink'); return }
  try {
    await deps.writeClipboard({ text: link })
    showToast(target, 'webLinkCopied')
  } catch (error) {
    console.error('[os] could not copy the web link', error)
    showFailure(target, 'linkCopyFailed', error)
  }
}

/** Asks before handing the message to the mail program; the dialog says the person started it, since no page asked. */
export async function emailLinkCommand (target: ShellWindow, deps: ShareDeps, tabId?: string): Promise<void> {
  const tab = tabOf(target, tabId)
  const address = shareAddressFor(tab)
  if (tab === undefined || address === undefined) { showToast(target, 'noAddress'); return }
  const url = mailtoFor(tab.title, address)
  try {
    const origin = originFromUrl(tab.url) ?? address
    if (!await deps.confirm({ window: target, tabId: tab.id }, { scheme: 'mailto', url, origin, initiator: 'person' })) return
    await deps.openExternal(url)
  } catch (error) {
    console.error('[os] could not open the mail program', error)
    showToast(target, 'mailFailed')
  }
}
