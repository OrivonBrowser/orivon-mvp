// What a press on a drawn mark needs before it opens a card: the tab is in front, the browser's own record holds a click or key of
// the person's behind it (spent once), and the document still has that element. Pure over its dependencies, so it runs under plain
// vitest; ./install-marks.ts binds it to the tabs and the site-popups record.
import type { MarkSender } from './mark-ipc.js'
import type { PressedMark } from './mark-documents.js'

export interface PressDeps {
  readonly inFront: (sender: MarkSender) => boolean
  /** The browser's record of the person's input to the tab, not the page's claim of it. */
  readonly personInput: (sender: MarkSender) => boolean
  readonly spendInput: (sender: MarkSender) => void
  readonly pressed: (sender: MarkSender, doc: string, slot: number) => PressedMark | undefined
  readonly open: (sender: MarkSender, pressed: PressedMark) => void
  readonly log: (line: string) => void
}

export function pressHandler (deps: PressDeps): (sender: MarkSender, doc: string, slot: number) => void {
  return (sender, doc, slot) => {
    if (!deps.inFront(sender)) return
    if (!deps.personInput(sender)) {
      deps.log(`[marks] ${sender.origin}: a press with no input of the person's behind it opened no card`)
      return
    }
    const pressed = deps.pressed(sender, doc, slot)
    if (pressed === undefined) return
    deps.spendInput(sender)
    deps.open(sender, pressed)
  }
}
