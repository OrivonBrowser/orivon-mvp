// The "Test" of a tunnel: a button and the answer beside it, a custom control because it is a result rather than a setting. Each tunnel of the list has one, and the person's own address
// has a row of its own too.
import { h } from '../../shared/dom.js'
import { nymTestingWords, nymTestWords } from '../../shared/nym-words.js'
import { proxyTestWords } from '../../shared/proxy-words.js'
import type { RoutePart, TunnelTestResult } from '../route-part.js'
import type { SettingsState } from '../state.js'

export const CARRIED_WORDS = 'The tunnel carried a connection.'
export const NOT_CARRIED_WORDS = 'The tunnel did not carry a connection.'

export function testWords (result: TunnelTestResult): string {
  if ('tunnel' in result) return result.ok ? CARRIED_WORDS : NOT_CARRIED_WORDS
  return result.nym === true ? nymTestWords(result) : proxyTestWords(result)
}

/** The test of the tunnel `key`; `subject` is what an answer is about, so one is not shown once the setting holds something else. `blocked` says it cannot be asked now. */
export function testControl (part: RoutePart, key: string, subject: string, blocked: boolean, name: string, slow = false): HTMLElement {
  const busy = part.busy && part.testing === key
  const button = h('button', { className: 'btn', type: 'button', textContent: busy ? 'Testing…' : 'Test', disabled: part.busy || blocked, onclick: () => { void part.test(subject, key) } })
  button.setAttribute('aria-label', `Test ${name}`)
  button.dataset['focus'] = `tunnel:${key}:test`
  const answer = part.last !== null && part.last.key === key && part.last.subject === subject ? part.last.result : null
  return h('span', { className: 'route-test' },
    // An earlier answer is not left standing next to "Testing…".
    busy && slow ? h('span', { className: 'muted', role: 'status', textContent: nymTestingWords() })
      : answer === null || busy ? h('span') : h('span', { className: answer.ok ? 'muted' : 'problem', role: answer.ok ? 'status' : 'alert', textContent: testWords(answer) }),
    button)
}

/** The row that tests the address saved for the person's own proxy. */
export function renderProxyTest (state: SettingsState): HTMLElement {
  const address = String(state.value('network.route.proxy') ?? '')
  return testControl(state.part<RoutePart>('route'), 'socks5', address, address === '' || state.isHeld('network.route.proxy'), 'your proxy')
}
