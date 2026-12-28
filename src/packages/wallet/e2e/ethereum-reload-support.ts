// What the live reload spec of a connected dApp records from a real site: every `window.ethereum` request with the time it was asked, the time
// and the form of its answer or error, every event a listener hears, what the page logs and throws, and whether the document drew anything.
// The provider the page is given is wrapped before the page's own scripts read it, so the record is what the page saw and not what main was asked.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'

/**
 * Runs in the page before its first script. It wraps the provider on `window.ethereum` and the ones the EIP-6963 announce hands out in an object that
 * inherits from the real one and logs every `request` and every listener it is given, as lines the spec reads from the page's console (`RL1 {json}`).
 * The wrapper calls the real provider from its own frame, so the caller the provider attributes the call to is still the page's script above it.
 */
export const PROBE_SCRIPT = String.raw`(() => {
  if (window.__rl1 !== undefined) return
  window.__rl1 = true
  const out = (kind, data) => {
    try { console.log('RL1 ' + JSON.stringify(Object.assign({ ev: kind, p: Math.round(performance.now()) }, data))) } catch (error) { console.log('RL1 {"ev":"logfail"}') }
  }
  const show = (value) => {
    let text
    try { text = JSON.stringify(value) } catch (error) { text = String(value) }
    if (text === undefined) return 'undefined'
    return text.length > 600 ? text.slice(0, 600) + '...(' + text.length + ' chars)' : text
  }
  let counter = 0
  const made = new WeakMap()
  const wrappers = new WeakSet()
  function wrap (provider) {
    if (provider === null || typeof provider !== 'object' || wrappers.has(provider)) return provider
    const known = made.get(provider)
    if (known !== undefined) return known
    const own = Object.create(provider)
    const heard = new Map()
    const define = (name, value) => Object.defineProperty(own, name, { value: value, writable: true, configurable: true, enumerable: false })
    define('request', function request (args) {
      const id = ++counter
      const started = performance.now()
      const method = args && args.method
      out('req', { id: id, method: method, params: show(args && args.params) })
      let pending
      try { pending = provider.request(args) } catch (error) {
        out('req-threw', { id: id, method: method, code: error && error.code, message: error && error.message })
        throw error
      }
      return Promise.resolve(pending).then(
        (result) => { out('res', { id: id, method: method, ms: Math.round(performance.now() - started), result: show(result) }); return result },
        (error) => { out('err', { id: id, method: method, ms: Math.round(performance.now() - started), code: error && error.code, message: error && error.message, data: show(error && error.data) }); throw error }
      )
    })
    const add = (name) => define(name, function (event, listener) {
      out('listen', { via: name, event: event })
      const byEvent = heard.get(event) || new Map()
      heard.set(event, byEvent)
      let wrapped = byEvent.get(listener)
      if (wrapped === undefined && typeof listener === 'function') {
        wrapped = function () { out('event', { event: event, args: show(Array.prototype.slice.call(arguments)) }); return listener.apply(this, arguments) }
        byEvent.set(listener, wrapped)
      }
      provider[name](event, wrapped === undefined ? listener : wrapped)
      return own
    })
    const drop = (name) => define(name, function (event, listener) {
      const wrapped = heard.get(event) && heard.get(event).get(listener)
      out('unlisten', { via: name, event: event })
      provider[name](event, wrapped === undefined ? listener : wrapped)
      return own
    })
    for (const name of ['on', 'addListener', 'once']) if (typeof provider[name] === 'function') add(name)
    for (const name of ['removeListener', 'off']) if (typeof provider[name] === 'function') drop(name)
    made.set(provider, own)
    wrappers.add(own)
    return own
  }
  const present = window.ethereum
  out('boot', { ethereum: present === undefined ? 'absent' : 'present', url: location.href })
  if (present !== undefined) {
    Object.defineProperty(window, 'ethereum', { value: wrap(present), writable: true, configurable: true, enumerable: true })
  }
  window.addEventListener('eip6963:announceProvider', (event) => {
    const detail = event.detail
    if (detail === null || typeof detail !== 'object' || wrappers.has(detail.provider)) return
    event.stopImmediatePropagation()
    out('announce', { name: detail.info && detail.info.name, rdns: detail.info && detail.info.rdns })
    window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: detail.info, provider: wrap(detail.provider) }) }))
  }, true)
  window.addEventListener('error', (event) => out('window-error', { message: event.message, source: event.filename, line: event.lineno }))
  window.addEventListener('unhandledrejection', (event) => out('unhandled-rejection', { reason: show(event.reason && (event.reason.message || event.reason)), code: event.reason && event.reason.code }))
})()`

export interface Entry { readonly at: number, readonly phase: string, readonly kind: string, readonly [field: string]: unknown }

/** What the document held at one moment: enough to tell a page that drew from one that did not. */
export interface DomState {
  readonly ms: number
  readonly state: string
  readonly title?: string | undefined
  readonly bodyChildren?: number | undefined
  readonly textLength?: number | undefined
  readonly nodes?: number | undefined
  readonly text?: string | undefined
  readonly hung?: boolean | undefined
}

export class Recorder {
  readonly entries: Entry[] = []
  phase = 'start'
  private readonly started = Date.now()
  constructor (readonly directory: string) { mkdirSync(directory, { recursive: true }) }

  note (kind: string, data: Record<string, unknown> = {}): void {
    this.entries.push({ at: Date.now() - this.started, phase: this.phase, kind, ...data })
  }

  /** Records what `view` logs, throws and fails to load, from now on. The page's console carries the provider's own lines. */
  watch (view: Page): void {
    view.on('console', (message) => {
      const text = message.text()
      if (text.startsWith('RL1 ')) {
        try { this.note('provider', JSON.parse(text.slice(4)) as Record<string, unknown>) } catch { this.note('provider-unreadable', { text: text.slice(0, 300) }) }
        return
      }
      this.note('console', { type: message.type(), text: text.slice(0, 600), at_url: message.location().url.slice(0, 160) })
    })
    view.on('pageerror', (error) => { this.note('pageerror', { message: error.message.slice(0, 600), stack: (error.stack ?? '').slice(0, 900) }) })
    view.on('requestfailed', (request) => { this.note('requestfailed', { url: request.url().slice(0, 200), failure: request.failure()?.errorText }) })
    view.on('response', (response) => { if (response.status() >= 400) this.note('http', { status: response.status(), url: response.url().slice(0, 200) }) })
  }

  /** The document as it is now, within `limitMs`: a page whose main thread is stuck is reported as hung, not waited for. */
  async dom (view: Page, limitMs = 8_000): Promise<DomState> {
    const read = view.evaluate(() => ({
      state: document.readyState,
      title: document.title,
      bodyChildren: document.body?.children.length ?? -1,
      textLength: document.body?.innerText.length ?? -1,
      nodes: document.getElementsByTagName('*').length,
      text: (document.body?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 240)
    }))
    const started = Date.now()
    const outcome = await Promise.race([
      read.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error: String(error).slice(0, 200) })),
      new Promise<{ ok: false, error: string }>((resolve) => setTimeout(() => { resolve({ ok: false, error: `no answer in ${limitMs} ms` }) }, limitMs))
    ])
    const state: DomState = outcome.ok ? { ms: Date.now() - started, ...outcome.value } : { ms: Date.now() - started, state: outcome.error, hung: true }
    this.note('dom', { ...state })
    return state
  }

  async shot (view: Page, name: string): Promise<void> {
    try {
      writeFileSync(join(this.directory, `${name}.png`), await view.screenshot({ timeout: 10_000 }))
      this.note('screenshot', { name })
    } catch (error) {
      this.note('screenshot-failed', { name, error: String(error).slice(0, 200) })
    }
  }

  save (file = 'record.json'): void {
    writeFileSync(join(this.directory, file), JSON.stringify(this.entries, null, 1))
  }
}

/** The visible buttons and links of the page, by their words: what a person could press to connect. */
export async function pressables (view: Page): Promise<string[]> {
  return await view.evaluate(() => {
    const seen: string[] = []
    for (const element of Array.from(document.querySelectorAll('button, a, [role="button"]'))) {
      const box = element.getBoundingClientRect()
      const text = (element.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (box.width > 0 && box.height > 0 && text !== '' && text.length < 60 && !seen.includes(text)) seen.push(text)
    }
    return seen.slice(0, 60)
  }).catch(() => [])
}

/** One line per provider line of a phase: a request when it was asked, its answer or error with how long it took, an event, and the requests that never came back. */
export function requestTable (entries: readonly Entry[], phase: string): string[] {
  const rows = entries.filter((entry) => entry.phase === phase && entry.kind === 'provider')
  const lines: string[] = []
  const asked = new Map<number, Entry>()
  const answered = new Set<unknown>()
  for (const row of rows) {
    const event = row['ev'] as string
    const id = row['id'] as number | undefined
    const when = `${String(row.at).padStart(7)} ms`
    if (event === 'req' && id !== undefined) { asked.set(id, row); lines.push(`${when}  #${String(id)} ${String(row['method'])} ${String(row['params'])}`) }
    else if (event === 'res') { answered.add(id); lines.push(`${when}  #${String(id)} ${String(row['method'])} -> ${String(row['result'])} (${String(row['ms'])} ms)`) }
    else if (event === 'err') { answered.add(id); lines.push(`${when}  #${String(id)} ${String(row['method'])} !! ${String(row['code'])} ${String(row['message'])} (${String(row['ms'])} ms)`) }
    else lines.push(`${when}  ${event} ${JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key]) => !['at', 'phase', 'kind', 'ev', 'p'].includes(key))))}`)
  }
  for (const [id, entry] of asked) if (!answered.has(id)) lines.push(`${String(entry.at).padStart(7)} ms  #${String(id)} ${String(entry['method'])} NEVER ANSWERED in this phase`)
  return lines
}
