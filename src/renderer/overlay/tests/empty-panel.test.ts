import { afterEach, expect, it, vi } from 'vitest'
import { FakeNode } from '../../tests/fake-dom.js'
import type { Overlay, OverlayPage } from '../kit.js'
import { questionPage } from '../question/page.js'
import { screenSharePickerPage } from '../screen-share-picker/page.js'
import { sitePromptPage } from '../site-prompt/page.js'

afterEach(() => { vi.unstubAllGlobals() })

const overlay = { onEvent: () => () => {}, request: async () => await Promise.resolve(undefined), close: () => {}, closeOnBlur: () => {} } as unknown as Overlay

function mounted (page: OverlayPage): FakeNode {
  vi.stubGlobal('window', { addEventListener: () => {} })
  vi.stubGlobal('document', { createElement: (tag: string) => new FakeNode(tag), createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { text }) })
  const content = new FakeNode('div')
  page.mount(content as unknown as HTMLElement, overlay)
  return content.kids[0] as FakeNode
}

// The page is on screen a moment before main's reply says what to ask. A panel that looks ready then is pressed as soon as
// its buttons appear, inside the answer guard, and that press is dropped.
it.each<[string, OverlayPage]>([
  ['the permission prompt', sitePromptPage],
  ['the question panel', questionPage],
  ['the screen share picker', screenSharePickerPage]
])('%s does not look ready to answer before main has sent what it asks', (_name, page) => {
  expect(mounted(page).classes.has('arming')).toBe(true)
})
