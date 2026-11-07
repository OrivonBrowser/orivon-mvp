// The two things the Web3 Score card asks of the marks of the tab in front: whether it has any, and to pulse them, so the
// person can tell the browser's marks from a page's drawings. Bound by ./install-marks.ts; a card opened before that, or
// in a build without it, finds nothing to pulse.
import type { WebContents } from 'electron'

export interface MarkPulse {
  readonly has: (contents: WebContents) => boolean
  readonly pulse: (contents: WebContents) => boolean
}

let bound: MarkPulse | undefined

export const markPulse: MarkPulse & { readonly bind: (next: MarkPulse | undefined) => void } = {
  bind: (next) => { bound = next },
  has: (contents) => bound?.has(contents) ?? false,
  pulse: (contents) => bound?.pulse(contents) ?? false
}
