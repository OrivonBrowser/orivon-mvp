import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { Place } from '../router.js'
import type { PageContext, Snapshot } from '../types.js'
import type { UnpackedFolder } from '../unpacked-model.js'
import { disarm, onArmChange } from '../views/two-press.js'
import { unpackedView } from '../views/unpacked.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the Unpacked view drew.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => {
  disarm()
  vi.unstubAllGlobals()
})

const PLACE: Place = { view: 'unpacked' }

const FOLDER: UnpackedFolder = {
  origin: 'https://site-0a1b2c3d.unpacked.invalid',
  path: '/work/acme/site',
  basename: 'site',
  host: 'site-0a1b2c3d.unpacked.invalid',
  bundleHash: 'sha256:abc',
  declarations: [{ id: 'names', name: 'Acme names', providerId: 'integration:abc#names' }],
  state: { kind: 'loaded', count: 1 }
}

interface Rig {
  readonly root: FakeNode
  readonly requests: Array<{ type: string, resolve: (answer: unknown) => void }>
  readonly said: Array<string | null>
  readonly card: () => FakeNode | undefined
  readonly button: (action: string) => FakeNode | undefined
}

/** Draws the view with `folders` as main answered them; each command the page sends waits for the test to answer it. */
async function drawn (folders: readonly UnpackedFolder[]): Promise<Rig> {
  const root = new FakeNode('div')
  const requests: Rig['requests'] = []
  const said: Array<string | null> = []
  const snapshot = { rows: [], groups: [], gaps: [], unpacked: { on: true, count: folders.length } } as unknown as Snapshot
  const ctx: PageContext = {
    snapshot,
    isPrivate: false,
    announce: () => {},
    say: (words: string | null) => { said.push(words) },
    repaint: () => { unpackedView.render(root as unknown as HTMLElement, PLACE, ctx) },
    refresh: () => { ctx.repaint() },
    request: async (type: string) => await new Promise((resolve) => {
      if (type === 'unpacked.list') resolve({ on: true, folders })
      else requests.push({ type, resolve })
    })
  } as unknown as PageContext
  // The page redraws when the armed control changes; the view alone does not.
  onArmChange(() => { ctx.repaint() })
  // A view that was left (the switch off) forgets what main last said, so each test starts from nothing.
  unpackedView.render(root as unknown as HTMLElement, PLACE, { ...ctx, snapshot: { ...snapshot, unpacked: { on: false, count: 0 } } as unknown as Snapshot })
  unpackedView.render(root as unknown as HTMLElement, PLACE, ctx)
  await Promise.resolve()
  await Promise.resolve()
  const card = (): FakeNode | undefined => root.querySelectorAll('.unpacked-card')[0]
  return { root, requests, said, card, button: (action) => card()?.querySelectorAll('.btn').find((each) => each.dataset['action'] === action) }
}

const press = (button: FakeNode | undefined): void => {
  const click = (button as unknown as { onclick?: () => void } | undefined)?.onclick
  if (click === undefined) throw new Error('no such button')
  click()
}

describe('the card of a folder loaded as an integration', () => {
  it('is titled with the name of the integration the folder loaded, never the folder\'s own name, and shows the folder\'s path under it', async () => {
    const { card } = await drawn([FOLDER])
    expect(card()?.querySelector('.unpacked-name')?.textContent).toBe('Acme names')
    expect(card()?.querySelector('.unpacked-path')?.textContent).toBe('Unpacked · /work/acme/site')
  })

  it('names every integration a folder loaded once, and a folder that loaded none by its own name', async () => {
    const many = await drawn([{ ...FOLDER, declarations: [{ id: 'a', name: 'Acme names' }, { id: 'b', name: 'Acme node' }, { id: 'c', name: 'Acme names' }] }])
    expect(many.card()?.querySelector('.unpacked-name')?.textContent).toBe('Acme names, Acme node')
    const none = await drawn([{ ...FOLDER, declarations: [], state: { kind: 'refused', words: 'Orivon cannot load this folder.' } }])
    expect(none.card()?.querySelector('.unpacked-name')?.textContent).toBe('site')
  })

  it('labels each button with the integration, as the heading names it', async () => {
    const { button } = await drawn([FOLDER])
    expect(button('reload')?.getAttribute('aria-label')).toBe('Reload: Acme names')
    expect(button('remove')?.getAttribute('aria-label')).toBe('Remove: Acme names')
  })

  it('says Press again to remove on the first press of Remove, as every other Integrations page does, and removes on the second', async () => {
    const { button, requests } = await drawn([FOLDER])
    expect(button('remove')?.textContent).toBe('Remove')
    press(button('remove'))
    expect(button('remove')?.textContent).toBe('Press again to remove')
    expect(requests).toEqual([])
    press(button('remove'))
    expect(requests.map((each) => each.type)).toEqual(['unpacked.remove'])
  })

  it('shows Reload working until it ends: the button says so and is busy, and the card\'s other buttons wait', async () => {
    const { button, requests, card } = await drawn([FOLDER])
    expect(button('reload')?.textContent).toBe('Reload')
    expect(button('reload')?.getAttribute('aria-busy')).toBeNull()
    press(button('reload'))
    expect(requests.map((each) => each.type)).toEqual(['unpacked.reload'])
    expect(button('reload')?.textContent).toBe('Reloading...')
    expect(button('reload')?.getAttribute('aria-busy')).toBe('true')
    expect(button('reload')?.getAttribute('aria-label')).toBe('Reloading...: Acme names')
    const others = card()?.querySelectorAll('.btn').filter((each) => each.dataset['action'] !== 'reload') ?? []
    expect(others.length).toBeGreaterThan(0)
    expect(others.every((each) => (each as unknown as { disabled: boolean }).disabled)).toBe(true)
    requests[0]?.resolve({ kind: 'loaded', words: 'Loaded.' })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(button('reload')?.textContent).toBe('Reload')
    expect(button('reload')?.getAttribute('aria-busy')).toBeNull()
  })

  it('shows Remove working once it is pressed twice', async () => {
    const { button, requests } = await drawn([FOLDER])
    press(button('remove'))
    press(button('remove'))
    expect(requests.map((each) => each.type)).toEqual(['unpacked.remove'])
    expect(button('remove')?.textContent).toBe('Removing...')
    expect(button('remove')?.getAttribute('aria-busy')).toBe('true')
    expect(button('reload')?.textContent).toBe('Reload')
  })
})
