// The node runner's sheet: the integration's name, whether its host runs, a Close button, and an empty body that the browser lays the
// integration's own runner page over. The page reports where its body is, in its own pixels, and nothing else; main puts the runner there.
import type { RunnerSheetEvent, RunnerSheetView } from '../../../main/integration-host/runner-sheet.js'
import { h } from '../../pages/shared/dom.js'
import type { Overlay, OverlayPage } from '../kit.js'
import './node-runner.css'

const OPENING = 'Opening the node runner...'
const FAILED = 'The node runner did not open. Close this and try again.'
const NO_ROOM = 'Make the window larger to show the node runner.'
const NO_PAGE = 'This node runs as a component and has no page of its own'

export function isRunnerSheetView (value: unknown): value is RunnerSheetView {
  if (typeof value !== 'object' || value === null) return false
  const view = value as Record<string, unknown>
  return typeof view['token'] === 'string' && typeof view['title'] === 'string' && typeof view['status'] === 'string' && typeof view['hasPage'] === 'boolean'
}

export function isRunnerSheetEvent (value: unknown): value is RunnerSheetEvent {
  if (typeof value !== 'object' || value === null) return false
  const event = value as Record<string, unknown>
  return event['type'] === 'failed' || event['type'] === 'hidden' || (event['type'] === 'status' && typeof event['status'] === 'string')
}

export const nodeRunnerPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const title = h('h1', { className: 'sheet-title runner-title', id: 'runner-title' })
    const status = h('p', { className: 'runner-status', role: 'status' })
    const close = h('button', { type: 'button', className: 'btn runner-close' }, 'Close')
    const message = h('p', { className: 'runner-message' }, OPENING)
    const body = h('div', { className: 'runner-body' }, message)
    content.append(h('div', { className: 'runner-sheet', role: 'dialog' },
      h('div', { className: 'runner-head' }, h('div', { className: 'runner-heading' }, title, status), close),
      body))
    content.querySelector('.runner-sheet')?.setAttribute('aria-labelledby', 'runner-title')
    close.addEventListener('click', () => { overlay.close() })

    let token = ''
    let hasPage = true
    const report = (): void => {
      if (token === '' || !hasPage) return
      const box = body.getBoundingClientRect()
      void overlay.request({ type: 'frame', token, rect: { x: box.left, y: box.top, width: box.width, height: box.height } })
    }
    new ResizeObserver(report).observe(body)
    overlay.onEvent((event) => {
      if (!isRunnerSheetEvent(event)) return
      if (event.type === 'status') status.textContent = event.status
      else message.textContent = event.type === 'hidden' ? NO_ROOM : FAILED
    })

    return {
      shown (payload) {
        if (!isRunnerSheetView(payload)) { overlay.close(); return }
        token = payload.token
        hasPage = payload.hasPage
        title.textContent = payload.title
        status.textContent = payload.status
        message.textContent = hasPage ? OPENING : NO_PAGE
        close.focus()
        report()
      }
    }
  }
}
