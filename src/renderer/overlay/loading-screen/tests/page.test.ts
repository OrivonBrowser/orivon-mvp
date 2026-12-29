import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadingScreenView } from '../../../../main/loading-screen/loading-screen-overlay.js'
import type { LoadStep, LoadSteps } from '../../../../protocols/resolution/progress.js'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { Overlay } from '../../kit.js'
import { loadingScreenPage } from '../page.js'

const STARTED = Date.UTC(2026, 10, 6, 12, 0, 0)

const NAME_DONE: LoadStep = { stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points', state: 'done', detail: 'Found 1 record: IPFS', startedMs: 0, endedMs: 900 }
const CONTENT_RUNNING: LoadStep = { stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'running', startedMs: 1000, limitMs: 18_000 }

const view = (over: Partial<LoadingScreenView> = {}): LoadingScreenView => ({ title: 'Loading from IPFS', detail: 'Every block is checked.', address: 'ipfs://vitalik.eth/', busy: true, ...over })
const loadSteps = (steps: LoadStep[], over: Partial<LoadSteps> = {}): LoadSteps => ({ startedAt: STARTED, steps, ...over })

function rig () {
  const doc = {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  }
  vi.stubGlobal('document', doc)
  const content = new FakeNode('div')
  const listeners: Array<(event: unknown) => void> = []
  const overlay: Overlay = {
    name: 'loading-screen', platform: 'linux', request: vi.fn(), close: vi.fn(), closeOnBlur: vi.fn(),
    onEvent: (listener) => { listeners.push(listener); return () => {} }
  }
  const mounted = loadingScreenPage.mount(content as unknown as HTMLElement, overlay)
  const find = (selector: string): FakeNode => {
    const found = content.querySelector(selector)
    if (found === null) throw new Error(`no ${selector}`)
    return found
  }
  const send = (event: unknown): void => { for (const listener of listeners) listener(event) }
  return { content, overlay, mounted, find, send }
}

/** Every text the screen shows, by node, so a test can say which nodes changed. */
function texts (content: FakeNode): Map<FakeNode, string> {
  const out = new Map<FakeNode, string>()
  const walk = (node: FakeNode): void => {
    if (node.kids.length === 0) out.set(node, node.textContent)
    for (const kid of node.kids) walk(kid)
  }
  walk(content)
  return out
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(STARTED + 4000) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the loading screen page, as the seconds pass', () => {
  it('draws the ruler Name done and Content current with the running step, and a second later changes only its elapsed text and its bar', () => {
    const { content, mounted, find } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })

    const marks = content.querySelectorAll('.loading-screen-stage')
    expect(marks.map((mark) => [mark.dataset['stage'], mark.dataset['state']])).toEqual([['name', 'done'], ['content', 'current'], ['page', 'pending']])
    expect(find('.loading-screen-by').textContent).toBe("Orivon's IPFS node")
    expect(find('.loading-screen-elapsed').textContent).toBe('3 s')
    expect(find('.loading-screen-detail').textContent).toBe('Loading the content')
    expect(find('.loading-screen-bar').getAttribute('data-mode')).toBe('limit')
    expect(find('.loading-screen-fill').style.getPropertyValue('width')).toBe('16.7%')

    const elapsed = find('.loading-screen-elapsed')
    const fill = find('.loading-screen-fill')
    const announcer = find('.loading-screen-announce')
    const announced = announcer.textContent
    expect(announced).toContain("Orivon's IPFS node")
    const before = texts(content)

    vi.advanceTimersByTime(1000)

    const after = texts(content)
    expect(find('.loading-screen-elapsed')).toBe(elapsed)
    expect(find('.loading-screen-fill')).toBe(fill)
    expect(elapsed.textContent).toBe('4 s')
    expect(fill.style.getPropertyValue('width')).toBe('22.2%')
    const changed = [...after].filter(([node, text]) => before.get(node) !== text).map(([node]) => node)
    expect(changed).toEqual([...after.keys()].filter((node) => node === elapsed || elapsed.kids.includes(node)))
    expect(announcer.textContent).toBe(announced)
  })

  it('announces again only when the stage or the current step changes, never for a tick or a new line', () => {
    const { mounted, find, send } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    const announcer = find('.loading-screen-announce')
    const first = announcer.textContent
    vi.advanceTimersByTime(3000)
    expect(announcer.textContent).toBe(first)

    send({ type: 'steps', steps: loadSteps([NAME_DONE, { ...CONTENT_RUNNING, detail: '3 of 9 blocks, 120 KB', fraction: 0.33 }]) })
    expect(announcer.textContent).toBe(first)
    expect(find('.loading-screen-detail').textContent).toBe('3 of 9 blocks, 120 KB')

    const failed: LoadStep = { ...CONTENT_RUNNING, state: 'failed', detail: 'did not answer within 6.2 s', endedMs: 7200 }
    const next: LoadStep = { stage: 'content', by: 'IPFS public gateways', label: 'Loading the content', state: 'running', startedMs: 7200, limitMs: 9000 }
    send({ type: 'steps', steps: loadSteps([NAME_DONE, failed, next]) })
    expect(announcer.textContent).not.toBe(first)
    expect(announcer.textContent).toContain('IPFS public gateways')
  })
})

describe('the loading screen page, once main says it stopped', () => {
  it('stops counting, as a warm cover is between two loads, and counts again from the clock when it is shown again', () => {
    const { mounted, find, send } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    expect(vi.getTimerCount()).toBe(1)
    send({ type: 'stop' })
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    expect(find('.loading-screen-elapsed').textContent).toBe('3 s')
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    expect(find('.loading-screen-elapsed').textContent).toBe('1 min 3 s')
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1000)
    expect(find('.loading-screen-elapsed').textContent).toBe('1 min 4 s')
  })

  it('does not start counting again for a report that comes after it stopped, only for the next show', () => {
    const { mounted, send } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    send({ type: 'stop' })
    send({ type: 'steps', steps: loadSteps([NAME_DONE, { ...CONTENT_RUNNING, detail: '1 of 3 blocks' }]) })
    expect(vi.getTimerCount()).toBe(0)
    mounted.shown(view())
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    expect(vi.getTimerCount()).toBe(1)
  })

  it('keeps the ruler and the step when it is shown again with the steps, as a cover asked for the same address again is', () => {
    const { mounted, find, content } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    const marks = content.querySelectorAll('.loading-screen-stage')
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    expect(find('.loading-screen').dataset['mode']).toBe('steps')
    expect(content.querySelectorAll('.loading-screen-stage')).toEqual(marks)
    expect(find('.loading-screen-by').textContent).toBe("Orivon's IPFS node")
    expect(vi.getTimerCount()).toBe(1)
  })
})

describe('the loading screen page, as read by a screen reader', () => {
  it('keeps the live region outside the column that says it is busy', () => {
    const { content, mounted, find } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    const column = find('.loading-screen')
    expect(column.getAttribute('aria-busy')).toBe('true')
    expect(column.querySelector('.loading-screen-announce')).toBeNull()
    expect(find('.loading-screen-announce').parent).toBe(content)
    expect(find('.loading-screen-announce').getAttribute('aria-live')).toBe('polite')
  })
})

describe('the loading screen page, before and between reports', () => {
  it('is the protocol\'s line and a sliding bar until the verifier host has said how the load goes', () => {
    const { mounted, find } = rig()
    mounted.shown(view())
    expect(find('.loading-screen').dataset['mode']).toBe('plain')
    expect(find('.loading-screen-title').textContent).toBe('Loading from IPFS')
    expect(find('.loading-screen-address').title).toBe('ipfs://vitalik.eth/')
    expect(find('.loading-screen-detail').textContent).toBe('Every block is checked.')
    expect(find('.loading-screen-detail').hidden).toBe(false)
    expect(find('.loading-screen-ruler').hidden).toBe(true)
    expect(find('.loading-screen-step').hidden).toBe(true)
    expect(find('.loading-screen-tried').hidden).toBe(true)
    expect(find('.loading-screen-bar').hidden).toBe(false)
    expect(find('.loading-screen-bar').getAttribute('data-mode')).toBe('indeterminate')
    expect(find('.loading-screen-announce').textContent).toBe('Loading from IPFS. Every block is checked.')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('draws no bar when a sheet says nothing is moving, and no line when the protocol gives none', () => {
    const { mounted, find } = rig()
    mounted.shown(view({ busy: false, detail: '' }))
    expect(find('.loading-screen-bar').hidden).toBe(true)
    expect(find('.loading-screen-detail').hidden).toBe(true)
    expect(find('.loading-screen').getAttribute('aria-busy')).toBe('false')
  })

  it('switches to the steps when the first report arrives, and back when it is shown again for another load', () => {
    const { mounted, find, send } = rig()
    mounted.shown(view())
    send({ type: 'steps', steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    expect(find('.loading-screen').dataset['mode']).toBe('steps')
    expect(find('.loading-screen-ruler').hidden).toBe(false)
    expect(find('.loading-screen-step').hidden).toBe(false)
    expect(vi.getTimerCount()).toBe(1)
    mounted.shown(view({ title: 'Loading', detail: '' }))
    expect(find('.loading-screen').dataset['mode']).toBe('plain')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the steps when main words the screen again for a scheme it learned', () => {
    const { mounted, find, send } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    send({ type: 'view', view: view({ title: 'Loading from Swarm', address: 'bzz://vitalik.eth/' }) })
    expect(find('.loading-screen-title').textContent).toBe('Loading from Swarm')
    expect(find('.loading-screen-address').title).toBe('bzz://vitalik.eth/')
    expect(find('.loading-screen-by').textContent).toBe("Orivon's IPFS node")
  })

  it('closes for a show that is not a view, and ignores an event that is neither a view nor steps', () => {
    const { overlay, mounted, send, find } = rig()
    mounted.shown({ title: 'x' })
    expect(overlay.close).toHaveBeenCalledTimes(1)
    mounted.shown(view())
    send({ type: 'steps', steps: { startedAt: 'now', steps: [] } })
    send({ type: 'steps', steps: null })
    send({ type: 'other' })
    send(null)
    expect(find('.loading-screen').dataset['mode']).toBe('plain')
  })

  it('draws every string as text, so markup in a step stays words', () => {
    const { mounted, find } = rig()
    const hostile: LoadStep = { ...CONTENT_RUNNING, by: '<img src=x onerror=alert(1)>', label: '<b>Loading</b>', detail: '<script>1</script>' }
    mounted.shown({ ...view({ address: 'ipfs://<i>x</i>/' }), steps: loadSteps([NAME_DONE, hostile]) })
    expect(find('.loading-screen-by').textContent).toBe('<img src=x onerror=alert(1)>')
    expect(find('.loading-screen-detail').textContent).toBe('<script>1</script>')
    expect(find('.loading-screen-by').title).toBe('<img src=x onerror=alert(1)>')
    expect(find('.loading-screen-detail').title).toBe('<script>1</script>')
  })

  it('shows the full text of a long step in the title, for the column cuts it', () => {
    const { mounted, find } = rig()
    const long = 'x'.repeat(100)
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, { ...CONTENT_RUNNING, by: 'IPFS '.repeat(9).trim(), detail: long }]) })
    expect(find('.loading-screen-by').title).toBe('IPFS '.repeat(9).trim())
    expect(find('.loading-screen-detail').title).toBe(long)
  })
})

describe('the loading screen page, as the load goes wrong and ends', () => {
  const FAILED: LoadStep = { ...CONTENT_RUNNING, state: 'failed', detail: 'did not answer within 6.2 s', endedMs: 7200 }
  const NEXT: LoadStep = { stage: 'content', by: 'IPFS Public gateways', label: 'Loading the content', state: 'running', startedMs: 7200, limitMs: 9000 }

  it('says what was tried before, with the full list in the title, and starts the next step\'s time and bar over', () => {
    const { mounted, find } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, FAILED, NEXT]) })
    expect(find('.loading-screen-by').textContent).toBe('IPFS Public gateways')
    expect(find('.loading-screen-tried').hidden).toBe(false)
    expect(find('.loading-screen-tried').textContent).toBe("1 source tried before: Orivon's IPFS node (did not answer within 6.2 s)")
    expect(find('.loading-screen-tried').title).toBe(find('.loading-screen-tried').textContent)
    expect(find('.loading-screen-elapsed').textContent).toBe('0 s')
    expect(find('.loading-screen-fill').style.getPropertyValue('width')).toBe('0%')
  })

  it('reads the failed stage in red, hides the bar and stops counting once the load ended failed', () => {
    const { mounted, find } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, FAILED], { ended: 'failed' }) })
    const marks = find('.loading-screen-ruler').kids.map((item) => item.dataset['state'])
    expect(marks).toEqual(['done', 'failed', 'pending'])
    expect(find('.loading-screen-bar').hidden).toBe(true)
    expect(find('.loading-screen-elapsed').textContent).toBe('6 s')
    expect(vi.getTimerCount()).toBe(0)
    expect(find('.loading-screen-announce').textContent).toContain('Did not work')
  })

  it('reads an Ask row as asking and announces that the person is waited for', () => {
    const { mounted, find } = rig()
    const asking: LoadStep = { stage: 'content', by: 'HTTPS The site\'s server', label: 'Loading the content', state: 'asking', detail: 'waiting for your answer', startedMs: 1000 }
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, asking], { ended: 'failed' }) })
    expect(find('.loading-screen-ruler').kids.map((item) => item.dataset['state'])).toEqual(['done', 'asking', 'pending'])
    expect(find('.loading-screen-announce').textContent).toContain('Waiting for your answer')
    expect(find('.loading-screen-detail').textContent).toBe('waiting for your answer')
  })

  it('counts a step only the shell knows up while the cover waits for the page to be ready, with the page stage current', () => {
    const { mounted, find } = rig()
    const content: LoadStep = { stage: 'content', by: 'IPFS Public gateways', label: 'Loading the content', state: 'done', startedMs: 1000, endedMs: 3000 }
    const fetched: LoadStep = { stage: 'page', by: 'IPFS Public gateways', label: 'Fetching /', state: 'done', startedMs: 3000, endedMs: 3200 }
    const showing: LoadStep = { stage: 'page', by: 'Orivon', label: 'Running the code of the page', state: 'running', startedMs: 3200 }
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, content, fetched, showing], { ended: 'loaded' }) })
    expect(find('.loading-screen-ruler').kids.map((item) => item.dataset['state'])).toEqual(['done', 'done', 'current'])
    expect(find('.loading-screen-by').textContent).toBe('Orivon')
    expect(find('.loading-screen-detail').textContent).toBe('Running the code of the page')
    expect(find('.loading-screen-elapsed').textContent).toBe('0 s')
    vi.advanceTimersByTime(2000)
    expect(find('.loading-screen-elapsed').textContent).toBe('2 s')
    expect(find('.loading-screen-bar').getAttribute('data-mode')).toBe('indeterminate')
  })

  it('shows a Connection mark first only when the load has a route step', () => {
    const { mounted, find } = rig()
    const route: LoadStep = { stage: 'route', by: 'Nym', label: 'Bringing up the tunnel', state: 'running', startedMs: 0 }
    mounted.shown({ ...view(), steps: loadSteps([route]) })
    expect(find('.loading-screen-ruler').kids.map((item) => item.dataset['stage'])).toEqual(['route', 'name', 'content', 'page'])
    send_(mounted, loadSteps([NAME_DONE, CONTENT_RUNNING]))
    expect(find('.loading-screen-ruler').kids.map((item) => item.dataset['stage'])).toEqual(['name', 'content', 'page'])
  })

  it('uses the fraction a source reported for the bar', () => {
    const { mounted, find } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, { ...CONTENT_RUNNING, fraction: 0.5 }]) })
    expect(find('.loading-screen-bar').getAttribute('data-mode')).toBe('fraction')
    expect(find('.loading-screen-fill').style.getPropertyValue('width')).toBe('50%')
  })

  it('slides the hairline when the step has neither a fraction nor a limit', () => {
    const { mounted, find } = rig()
    mounted.shown({ ...view(), steps: loadSteps([NAME_DONE, { stage: 'content', by: 'X', label: 'Y', state: 'running', startedMs: 1000 }]) })
    expect(find('.loading-screen-bar').getAttribute('data-mode')).toBe('indeterminate')
    expect(find('.loading-screen-fill').style.getPropertyValue('width')).toBe('')
  })
})

function send_ (mounted: ReturnType<typeof rig>['mounted'], steps: LoadSteps): void {
  mounted.shown({ ...view(), steps })
}

describe('the loading screen page, for the words of an integration', () => {
  it('says by whom they are until the verifier host has said how the load goes, and says nothing of it for any other address', () => {
    const { mounted, find } = rig()
    mounted.shown({ ...view({ title: 'Reading a contract', detail: 'Asking the chain', address: 'mynet://hello/', by: 'My network' }) })
    expect(find('.loading-screen-byline').textContent).toBe('by My network')
    expect(find('.loading-screen-byline').hidden).toBe(false)
    mounted.shown({ ...view() })
    expect(find('.loading-screen-byline').hidden).toBe(true)
    expect(find('.loading-screen-byline').textContent).toBe('')
  })

  it('leaves the line to the steps once they come, which name who is doing each', () => {
    const { mounted, find, send } = rig()
    mounted.shown({ ...view({ by: 'My network' }) })
    send({ type: 'steps', steps: loadSteps([NAME_DONE, CONTENT_RUNNING]) })
    expect(find('.loading-screen-byline').hidden).toBe(true)
  })

  it('shows nothing for a view whose by is not text', () => {
    const { mounted, overlay } = rig()
    mounted.shown({ ...view(), by: 1 })
    expect(overlay.close).toHaveBeenCalled()
  })
})
