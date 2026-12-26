// The built-in agent's panel, as the browser serves it from the files it ships: a list of conversations and one conversation with a
// text box. It draws what panel-model.ts says and sends what the person does to the hidden page over a BroadcastChannel; it holds no
// conversation of its own and reaches nothing else.
import { MAX_MESSAGE_CHARS } from './bounds.js'
import { exportWords, parseExportResult } from './export-result.js'
import { CALL_WORDS, INITIAL, THOUGHT_WORDS, checkpointChanges, checkpointTitle, compactedWords, kib, heldWords, reduce, restoreQuestion, shownItems, taskControl, thinkingKey, usageLine, waiting, workspaceLine } from './panel-model.js'
import type { PanelEvent, PanelState, ShownStep, ShownTask } from './panel-model.js'
import { emptyLine } from './panel-words.js'
import { CHANNEL, parseHostMessage } from './protocol.js'
import { recordOf, recordTitle } from './record-model.js'
import type { RecordCall, RecordTask } from './record-model.js'
import type { ExportFile, PanelMessage } from './protocol.js'
import type { CheckpointInfo } from './workspace/store.js'

/** The one thing the browser lends this page beyond the channel: saving files into a folder the person picks, on their press. */
interface FolderBridge {
  saveFolder: (files: readonly ExportFile[]) => Promise<unknown>
}

const channel = new BroadcastChannel(CHANNEL)
let state: PanelState = INITIAL
/** Every window's panel hears the channel: what this one asks for carries its name, so only its answers move it. */
const PANEL = crypto.randomUUID()
let greeted = false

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
  steer: byId<HTMLButtonElement>('steer'),
  pause: byId<HTMLButtonElement>('pause'),
  resume: byId<HTMLButtonElement>('resume'),
  stop: byId<HTMLButtonElement>('stop'),
  none: byId('none'),
  conversations: byId('conversations'),
  usage: byId('usage'),
  history: byId<HTMLButtonElement>('history'),
  workspace: byId<HTMLButtonElement>('workspace'),
  files: byId('files'),
  workspaceLine: byId('workspace-line'),
  export: byId<HTMLButtonElement>('export'),
  exportResult: byId('export-result'),
  noFiles: byId('no-files'),
  fileList: byId('file-list'),
  noCheckpoints: byId('no-checkpoints'),
  checkpoints: byId('checkpoints'),
  record: byId('record'),
  recordButton: byId<HTMLButtonElement>('record-button'),
  recordLine: byId('record-line'),
  noRecord: byId('no-record'),
  recordTasks: byId('record-tasks')
}

const tell = (message: PanelMessage): void => { channel.postMessage(message) }

function show (element: HTMLElement, text: string | null): void {
  element.hidden = text === null
  element.textContent = text ?? ''
}

const element = (tag: string, className: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { className, textContent: text })

/** The reasoning of a step, shut until the person opens it. It is the model's own words, drawn as text and never as markup. */
function drawThinking (key: string, thinking: string): HTMLElement {
  const disclosure = Object.assign(document.createElement('details'), { className: 'step-thinking', open: state.unfolded.includes(key) })
  disclosure.append(element('summary', 'step-thinking-label', 'Thinking'), element('span', 'step-thinking-text', thinking))
  // The disclosure is already as the person left it, so a card is not drawn again for it (that would also scroll the messages to the end).
  disclosure.addEventListener('toggle', () => { if (disclosure.open !== state.unfolded.includes(key)) state = reduce(state, { kind: 'unfold', key, open: disclosure.open }) })
  return disclosure
}

/** The line of a step whose reasoning the model did not share: said, and nothing to open. */
function drawThought (): HTMLElement {
  const line = element('span', 'step-thought', '')
  line.append(element('span', 'step-thought-label', THOUGHT_WORDS.label), element('span', 'step-thought-note', THOUGHT_WORDS.note))
  return line
}

/** What a step says of its model's reasoning, drawn under the step's label: the disclosure when there is reasoning to read, the line when it was not shared, else nothing. */
function drawReasoning (key: string, step: ShownStep): HTMLElement[] {
  if (step.kind !== 'model') return []
  return step.thinking !== '' ? [drawThinking(key, step.thinking)] : step.thoughtUnshared === true ? [drawThought()] : []
}

function drawTask (task: ShownTask): HTMLElement {
  const item = element('li', 'task', '')
  item.dataset.state = task.state
  const steps = element('ol', 'task-steps', '')
  for (const [at, step] of task.steps.entries()) {
    const row = element('li', 'step', '')
    row.dataset.kind = step.kind
    row.append(element('span', 'step-label', step.label), ...drawReasoning(thinkingKey(task.id, at), step), ...(step.text === '' ? [] : [element('span', 'step-text', step.text)]))
    if (step.kind === 'model' && step.calls.length > 0) {
      const calls = element('ul', 'calls', '')
      for (const call of step.calls) {
        const line = element('li', 'call', '')
        line.dataset.outcome = call.outcome
        line.append(element('span', 'call-name', `${call.name}: ${CALL_WORDS[call.outcome]}`), ...(call.summary === '' ? [] : [element('span', 'call-summary', call.summary)]))
        calls.append(line)
      }
      row.append(calls)
    }
    steps.append(row)
  }
  item.append(element('span', 'task-heading', task.heading), ...(task.failure === null ? [] : [element('span', 'task-failure', task.failure)]), element('span', 'task-tokens', task.tokens), ...(task.compacted === 0 ? [] : [element('span', 'task-kept', compactedWords(task.compacted))]), steps)
  if (task.unread > 0) item.append(element('span', 'task-wait', `${String(task.unread)} of your messages will be read at the next step.`))
  return item
}

function drawMessages (): void {
  const shown = shownItems(state)
  const pending = waiting(state)
  view.empty.hidden = shown.length > 0 || pending
  view.empty.textContent = emptyLine(state.mode)
  view.messages.replaceChildren(...shown.map((each) => {
    if (each.kind === 'task') return drawTask(each.task)
    const { message } = each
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
    open.addEventListener('click', () => { tell({ type: 'open', id: each.id, panel: PANEL }) })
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

function drawCheckpoint (info: CheckpointInfo): HTMLElement {
  const item = element('li', 'checkpoint', '')
  item.dataset.seq = String(info.seq)
  item.dataset.kind = info.kind
  item.append(element('span', 'checkpoint-title', checkpointTitle(info)), element('span', 'checkpoint-changes', checkpointChanges(info)), element('span', 'checkpoint-when', new Date(info.at).toLocaleString()))
  const row = element('div', 'row', '')
  if (state.restoring === info.seq) {
    const question = element('p', 'question', restoreQuestion(info))
    question.setAttribute('role', 'group')
    const confirm = element('button', 'confirm-restore', 'Restore')
    confirm.addEventListener('click', () => {
      dispatch({ kind: 'drop-restore' })
      tell({ type: 'restore', seq: info.seq, id: state.current?.id ?? null })
    })
    const keep = element('button', 'keep-files', 'Keep the files as they are')
    keep.addEventListener('click', () => { dispatch({ kind: 'drop-restore' }) })
    row.append(confirm, keep)
    item.append(question)
  } else {
    const restore = element('button', 'restore', 'Restore')
    restore.setAttribute('aria-label', `Restore the workspace to ${checkpointTitle(info).toLowerCase()}`)
    restore.addEventListener('click', () => { dispatch({ kind: 'ask-restore', seq: info.seq }) })
    row.append(restore)
  }
  item.append(row)
  return item
}

function drawRecordCall (call: RecordCall): HTMLElement {
  const line = element('li', 'record-call', '')
  line.dataset.outcome = call.outcome
  line.append(element('span', 'record-call-text', call.text), ...(call.answer === '' ? [] : [element('span', 'record-answer', call.answer)]))
  if (call.plan.length > 0) {
    const plan = element('ul', 'record-plan', '')
    plan.append(...call.plan.map((each) => element('li', 'record-plan-step', each)))
    line.append(plan)
  }
  return line
}

function drawRecordTask (task: RecordTask): HTMLElement {
  const item = element('li', 'record-task', '')
  item.dataset.state = task.state
  item.append(element('span', 'task-heading', task.heading), element('span', 'task-tokens', task.tokens))
  const steps = element('ol', 'record-steps', '')
  for (const step of task.steps) {
    const row = element('li', 'record-step', '')
    row.dataset.kind = step.kind
    row.append(element('span', 'step-label', step.text))
    if (step.calls.length > 0) {
      const calls = element('ul', 'record-calls', '')
      calls.append(...step.calls.map(drawRecordCall))
      row.append(calls)
    }
    steps.append(row)
  }
  item.append(steps)
  if (task.ended !== null) item.append(element('span', 'record-ended', task.ended))
  return item
}

function drawRecord (): void {
  const tasks = recordOf(state.current)
  view.recordLine.textContent = recordTitle(tasks.length)
  view.noRecord.hidden = tasks.length > 0
  view.recordTasks.replaceChildren(...tasks.map(drawRecordTask))
}

function drawFiles (): void {
  const files = state.workspace?.files ?? []
  const checkpoints = state.workspace?.checkpoints ?? []
  view.workspaceLine.textContent = workspaceLine(state.workspace)
  view.noFiles.hidden = files.length > 0
  view.fileList.replaceChildren(...files.map((file) => {
    const item = element('li', 'file', '')
    item.append(element('span', 'file-path', file.path), element('span', 'file-size', kib(file.bytes)))
    return item
  }))
  view.export.disabled = state.exporting || files.length === 0
  view.export.textContent = state.exporting ? 'Saving...' : 'Save as a folder'
  show(view.exportResult, state.exported)
  view.noCheckpoints.hidden = checkpoints.length > 0
  view.checkpoints.replaceChildren(...checkpoints.map(drawCheckpoint))
}

function render (): void {
  show(view.status, state.connected ? null : 'Starting the agent...')
  show(view.notice, state.notice)
  show(view.error, state.error)
  view.chat.hidden = state.view !== 'chat'
  view.list.hidden = state.view !== 'list'
  view.files.hidden = state.view !== 'files'
  view.record.hidden = state.view !== 'record'
  view.history.textContent = state.view === 'list' ? 'Back' : 'Conversations'
  view.workspace.textContent = state.view === 'files' ? 'Back' : 'Files'
  view.recordButton.textContent = state.view === 'record' ? 'Back' : 'Record'
  const control = taskControl(state)
  view.send.hidden = state.busy
  view.steer.hidden = !state.busy
  view.pause.hidden = control !== 'running'
  view.resume.hidden = control !== 'paused'
  view.stop.hidden = !state.busy
  view.field.placeholder = state.busy ? 'Add words for the next step' : 'Write a message'
  view.field.disabled = !state.connected
  drawMessages()
  drawList()
  drawFiles()
  drawRecord()
}

function dispatch (event: PanelEvent): void {
  state = reduce(state, event)
  render()
}

/** A message sent and not yet taken by the hidden page. */
let held: string | null = null

function submit (): void {
  const text = view.field.value
  if (text.trim() === '' || text.length > MAX_MESSAGE_CHARS) return
  view.field.value = ''
  if (state.busy) {
    dispatch({ kind: 'steered' })
    tell({ type: 'steer', text })
    return
  }
  dispatch({ kind: 'sent' })
  held = text
  tell({ type: 'send', id: state.current?.id ?? null, text, panel: PANEL })
}

/** Hands the files the hidden page sent to the browser's folder picker. The press that asked for them is still fresh: the browser checks that. */
async function saveFolder (files: readonly ExportFile[]): Promise<void> {
  const bridge = (window as unknown as { orivonAgentPanel?: FolderBridge }).orivonAgentPanel
  if (bridge === undefined) {
    dispatch({ kind: 'exported', words: 'This build cannot save a folder from here.' })
    return
  }
  try {
    dispatch({ kind: 'exported', words: exportWords(parseExportResult(await bridge.saveFolder(files))) })
  } catch {
    dispatch({ kind: 'exported', words: exportWords(null) })
  }
}

channel.onmessage = (event: MessageEvent<unknown>) => {
  const message = parseHostMessage(event.data)
  if (message === null) return
  const asked = state.exporting
  const words = heldWords(held, message, PANEL)
  held = words.held
  if (words.restore !== null && view.field.value === '') view.field.value = words.restore
  dispatch({ kind: 'host', message, mine: message.type === 'conversation' && message.for === PANEL })
  if (message.type === 'up') tell({ type: 'hello' })
  // A panel opened while a task runs shows that task, with its Stop and Pause.
  if (message.type === 'ready' && !greeted) {
    greeted = true
    if (message.busy !== null && state.current === null) tell({ type: 'open', id: message.busy, panel: PANEL })
  }
  if (message.type === 'export-files' && asked) void saveFolder(message.files)
}
byId('form').addEventListener('submit', (event) => { event.preventDefault(); submit() })
view.field.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit() }
})
view.stop.addEventListener('click', () => { tell({ type: 'stop' }) })
view.pause.addEventListener('click', () => { tell({ type: 'pause' }) })
view.resume.addEventListener('click', () => { tell({ type: 'resume' }) })
byId('new').addEventListener('click', () => { dispatch({ kind: 'new' }); tell({ type: 'mode' }); view.field.focus() })
view.history.addEventListener('click', () => { dispatch({ kind: 'show', view: state.view === 'list' ? 'chat' : 'list' }) })
view.workspace.addEventListener('click', () => {
  const opening = state.view !== 'files'
  dispatch({ kind: 'show', view: opening ? 'files' : 'chat' })
  if (opening) tell({ type: 'workspace' })
})
view.recordButton.addEventListener('click', () => { dispatch({ kind: 'show', view: state.view === 'record' ? 'chat' : 'record' }) })
view.export.addEventListener('click', () => {
  dispatch({ kind: 'exporting' })
  tell({ type: 'export' })
})
view.notice.addEventListener('click', () => { dispatch({ kind: 'dismiss' }) })
// The person changes the mode in the browser's frame around this page, which tells it nothing and fires no event in it: while the empty conversation is in
// view the page asks again every moment, so what it says the agent does is the mode the agent is in. Nothing is asked once there is a conversation to read.
const MODE_ASK_MS = 1500
const askMode = (): void => { if (state.connected && !document.hidden && state.view === 'chat' && state.current === null) tell({ type: 'mode' }) }
window.setInterval(askMode, MODE_ASK_MS)
document.addEventListener('visibilitychange', askMode)
render()
tell({ type: 'hello' })
