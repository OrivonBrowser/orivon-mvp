// The built-in agent's panel, as the browser serves it from the files it ships: a list of conversations and one conversation with a
// text box. It draws what panel-model.ts says and sends what the person does to the hidden page over a BroadcastChannel; it holds no
// conversation of its own and reaches nothing else.
import { MAX_MESSAGE_CHARS } from './bounds.js'
import { INITIAL, reduce, shownMessages, usageLine, waiting } from './panel-model.js'
import type { PanelEvent, PanelState } from './panel-model.js'
import { CHANNEL, parseHostMessage } from './protocol.js'
import type { PanelMessage } from './protocol.js'

const channel = new BroadcastChannel(CHANNEL)
let state: PanelState = INITIAL

const byId = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id)
  if (found === null) throw new Error(`the panel page has no #${id}`)
  return found as T
}
const view = {
  status: byId('status'),
  notice: byId('notice'),
  error: byId('error'),
  chat: byId('chat'),
  list: byId('list'),
  empty: byId('empty'),
  messages: byId('messages'),
  field: byId<HTMLTextAreaElement>('field'),
  send: byId<HTMLButtonElement>('send'),
  stop: byId<HTMLButtonElement>('stop'),
  none: byId('none'),
  conversations: byId('conversations'),
  usage: byId('usage'),
  history: byId<HTMLButtonElement>('history')
}

const tell = (message: PanelMessage): void => { channel.postMessage(message) }

function show (element: HTMLElement, text: string | null): void {
  element.hidden = text === null
  element.textContent = text ?? ''
}

function drawMessages (): void {
  const shown = shownMessages(state)
  const pending = waiting(state)
  view.empty.hidden = shown.length > 0 || pending
  view.messages.replaceChildren(...shown.map((message) => {
    const item = document.createElement('li')
    item.className = `message ${message.role}`
    const who = document.createElement('span')
    who.className = 'who'
    who.textContent = message.role === 'user' ? 'You' : message.cut ? 'Agent (stopped)' : 'Agent'
    const text = document.createElement('span')
    text.className = 'text'
    text.textContent = message.text
    item.append(who, text)
    return item
  }), ...(pending ? [Object.assign(document.createElement('li'), { className: 'message assistant', textContent: 'Waiting for your AI model...' })] : []))
  view.messages.scrollTop = view.messages.scrollHeight
}

function drawList (): void {
  view.none.hidden = state.conversations.length > 0
  view.conversations.replaceChildren(...state.conversations.map((each) => {
    const item = document.createElement('li')
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'open'
    const title = document.createElement('span')
    title.className = 'title'
    title.textContent = each.title
    const when = document.createElement('span')
    when.className = 'when'
    when.textContent = `${new Date(each.updatedAt).toLocaleString()} - ${String(each.messages)} messages`
    open.append(title, when)
    open.addEventListener('click', () => { tell({ type: 'open', id: each.id }) })
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = 'Delete'
    remove.setAttribute('aria-label', `Delete the conversation ${each.title}`)
    remove.addEventListener('click', () => { tell({ type: 'remove', id: each.id }) })
    item.append(open, remove)
    return item
  }))
  view.usage.textContent = usageLine(state.usage)
}

function render (): void {
  show(view.status, state.connected ? null : 'Starting the agent...')
  show(view.notice, state.notice)
  show(view.error, state.error)
  view.chat.hidden = state.view !== 'chat'
  view.list.hidden = state.view !== 'list'
  view.history.textContent = state.view === 'list' ? 'Back' : 'Conversations'
  view.send.hidden = state.busy
  view.stop.hidden = !state.busy
  view.field.disabled = !state.connected
  drawMessages()
  drawList()
}

function dispatch (event: PanelEvent): void {
  state = reduce(state, event)
  render()
}

function submit (): void {
  const text = view.field.value
  if (text.trim() === '' || state.busy || text.length > MAX_MESSAGE_CHARS) return
  view.field.value = ''
  dispatch({ kind: 'sent' })
  tell({ type: 'send', id: state.current?.id ?? null, text })
}

channel.onmessage = (event: MessageEvent<unknown>) => {
  const message = parseHostMessage(event.data)
  if (message === null) return
  dispatch({ kind: 'host', message })
  if (message.type === 'up') tell({ type: 'hello' })
}
byId('form').addEventListener('submit', (event) => { event.preventDefault(); submit() })
view.field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit() }
})
view.stop.addEventListener('click', () => { tell({ type: 'stop' }) })
byId('new').addEventListener('click', () => { dispatch({ kind: 'new' }); view.field.focus() })
view.history.addEventListener('click', () => { dispatch({ kind: 'show', view: state.view === 'list' ? 'chat' : 'list' }) })
view.notice.addEventListener('click', () => { dispatch({ kind: 'dismiss' }) })
render()
tell({ type: 'hello' })
