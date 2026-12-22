// Draws the report form once and keeps it in step with the state. The form is built a single time, so typing in
// it is never interrupted by a redraw; only the parts that depend on the state are updated when it changes.
import { h, replaceChildren } from '../shared/dom.js'
import { DIAGNOSTICS_HINT } from './hint-words.js'
import { ReportState } from './state.js'
import type { CrashRow, ProblemRow, SentRow, TestKind } from './state.js'

const KIND_TEXT: Readonly<Record<string, string>> = {
  'main-error': 'The browser stopped on an error',
  renderer: 'A page crashed',
  'child-process': 'A helper process crashed',
  'unclean-exit': 'Orivon did not shut down correctly'
}

/** What a recorded problem is called when its reason says more than its kind does: the desktop ended the window, Orivon did not fail. */
const REASON_TEXT: Readonly<Record<string, string>> = {
  'display-lost': 'The desktop\'s display server ended Orivon\'s window'
}

const FLASH_MS = 2000
const ARM_MS = 4000

const TESTS: ReadonlyArray<{ kind: TestKind, label: string, says: string }> = [
  { kind: 'renderer', label: 'Crash a tab', says: 'Opens a blank tab and ends its page process, as a crash would. The tab shows the card with a Report button. Orivon stays open.' },
  { kind: 'main-error', label: 'Throw an error in the main process', says: 'Closes Orivon at once, as an uncaught error does. The next start offers to report it.' },
  { kind: 'main-native', label: 'Crash Orivon natively', says: 'Closes Orivon at once with a native crash, which leaves a crash dump on this computer (nothing is uploaded). The next start offers to report it.' }
]

function when (stamp: string): string {
  const date = new Date(stamp)
  return Number.isNaN(date.getTime()) ? stamp : date.toLocaleString()
}

function crashLabel (row: CrashRow): string {
  const reported = row.reported ? ' (already reported)' : ''
  const named = REASON_TEXT[row.reason]
  if (named !== undefined) return `${named}: ${when(row.at)}${reported}`
  return `${KIND_TEXT[row.kind] ?? row.kind}: ${row.process}, ${row.reason}, ${when(row.at)}${reported}`
}

function problemLabel (row: ProblemRow): string {
  return `${row.summary} (${row.area}, ${when(row.lastAt)}${row.count > 1 ? `, ${row.count} times` : ''})`
}

function formatSize (bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`
}

function flash (button: HTMLButtonElement, then: string, now: string): void {
  button.textContent = now
  setTimeout(() => { button.textContent = then }, FLASH_MS)
}

interface Box {
  readonly row: HTMLElement
  readonly input: HTMLInputElement
  readonly label: HTMLElement
  readonly hint: HTMLElement
}

function box (id: string, text: string, hint: string): Box {
  const input = h('input', { type: 'checkbox', id })
  const label = h('span', { textContent: text })
  const note = h('span', { className: 'hint', textContent: hint })
  const row = h('label', { className: 'check include' }, input, h('span', { className: 'include-text' }, label, note))
  return { row, input, label, hint: note }
}

/** An option of the problem list: `kind` says which list its id belongs to, since the two are told apart by where they sit and not by their values. */
function choice (kind: 'crash' | 'problem', id: string, text: string): HTMLOptionElement {
  const option = h('option', { value: id, textContent: text })
  option.dataset['kind'] = kind
  return option
}

export function mountReport (root: HTMLElement, state: ReportState): void {
  const crashSelect = h('select', { className: 'select', id: 'report-crash' })
  const what = h('textarea', { className: 'textarea', id: 'report-what', rows: 6, placeholder: 'What were you doing, what did you expect, what happened instead?' })
  const contact = h('input', { className: 'text', id: 'report-contact', type: 'text', placeholder: 'An email address or a handle, if you want an answer' })
  const diagnosticsHint = DIAGNOSTICS_HINT
  const diagnostics = box('report-diagnostics', 'Technical details', diagnosticsHint)
  const log = box('report-log', 'Recent log', 'The last lines Orivon wrote about what it was doing. A line can name a page or a file Orivon was working with. Your home folder is replaced by ~.')
  const page = box('report-page', 'The crashed page\'s address', 'Which page was open in the tab that crashed.')
  const dump = box('report-dump', 'The crash dump', 'A memory snapshot of the crashed process. It may hold fragments of pages that were open.')
  const agentTask = box('report-agent-task', 'The AI agent\'s last task', 'The words you wrote to the agent that comes with Orivon in its latest task, its answer, and each step as the code, the function and how the call ended, added under what you wrote, up to 4 KB. Never what a tool answered or the words between steps. It is shown in full below before anything is sent.')
  const agentShown = h('pre', { className: 'raw-body task-shown', id: 'report-agent-task-text', tabIndex: 0, hidden: true, textContent: '' })
  const agentInstalled = h('p', { className: 'hint', id: 'report-agent-installed', hidden: true, textContent: 'The AI agent in use is one you installed. It keeps its conversation in its own session, and Orivon never reads it, so there is none to include.' })
  const details = h('div', { id: 'report-details' })
  const includes = h('div', { className: 'includes' }, diagnostics.row, log.row, page.row, dump.row, agentTask.row, agentShown, agentInstalled, details)
  const raw = h('pre', { className: 'raw-body', id: 'report-preview', tabIndex: 0, textContent: '' })
  const rawSize = h('span', { className: 'hint', id: 'report-size' })
  const plainWords = h('div', { id: 'report-plain', hidden: true })
  const copyButton = h('button', { className: 'btn', type: 'button', id: 'report-copy', textContent: 'Copy as text' })
  const sendButton = h('button', { className: 'btn primary', type: 'button', id: 'report-send', textContent: 'Send report' })
  const status = h('div', { role: 'status', id: 'report-status' })
  const sentList = h('div', { id: 'report-sent' })
  const privateNote = h('div', { className: 'banner info', id: 'report-private', hidden: true, textContent: 'This is a private session. No page address is kept or offered, and this window\'s reports are forgotten when it closes. The recent log starts unticked: if you tick it, it can name pages of this window.' })
  const loadError = h('div', { className: 'banner error', role: 'alert', hidden: true, textContent: 'The report form could not be loaded.' })

  const fieldOf = (label: string, control: HTMLElement, hint?: string): HTMLElement => h('label', { className: 'field' }, h('span', { textContent: label }), control, hint === undefined ? null : h('span', { className: 'hint', textContent: hint }))

  crashSelect.addEventListener('change', () => {
    const id = crashSelect.value
    if (id === '') state.set({ crashId: null, problemId: null })
    else if (crashSelect.selectedOptions[0]?.dataset['kind'] === 'problem') state.set({ problemId: id })
    else state.set({ crashId: id })
  })
  what.addEventListener('input', () => { state.set({ description: what.value }) })
  contact.addEventListener('input', () => { state.set({ contact: contact.value }) })
  diagnostics.input.addEventListener('change', () => { state.set({ diagnostics: diagnostics.input.checked }) })
  log.input.addEventListener('change', () => { state.set({ log: log.input.checked }) })
  page.input.addEventListener('change', () => { state.set({ page: page.input.checked }) })
  dump.input.addEventListener('change', () => { state.set({ dump: dump.input.checked }) })
  agentTask.input.addEventListener('change', () => { state.set({ agentTask: agentTask.input.checked }) })
  sendButton.onclick = () => { void state.send() }
  copyButton.onclick = () => { void state.copy().then((ok) => { flash(copyButton, 'Copy as text', ok ? 'Copied' : 'Could not copy') }) }

  const notice = h('button', { className: 'link-btn', type: 'button', id: 'report-notice', textContent: 'Privacy notice: Bug reports', onclick: () => { void state.openNotice() } })
  const disclosure = h('p', { className: 'fine', id: 'report-disclosure' },
    'Sent to telemetry.orivonstack.com and kept for 90 days. To find the cause, the maintainers may give it to an AI coding assistant (today Claude, by Anthropic, in the USA); pressing Send agrees to that. ',
    notice)

  const tests = h('details', { className: 'raw tests', id: 'report-tests' },
    h('summary', { textContent: 'Test the crash reporter' }),
    h('div', { className: 'tests-body' },
      ...TESTS.map((test) => h('div', { className: 'test' },
        h('button', { className: 'btn', type: 'button', id: `report-test-${test.kind}`, textContent: test.label, onclick: () => { void state.runTest(test.kind) } }),
        h('span', { className: 'hint', textContent: test.says })))))

  root.append(h('main', { className: 'page' },
    h('header', { className: 'head' },
      h('div', { className: 'mark', role: 'img', ariaLabel: 'Orivon' }),
      h('div', { className: 'head-text' },
        h('h1', { textContent: 'Report a problem' }),
        h('p', { className: 'sub', textContent: 'Nothing leaves this computer until you press Send. The report below is exactly what would be sent.' }))),
    privateNote,
    loadError,
    h('div', { className: 'card form' },
      fieldOf('Which problem is this about?', crashSelect),
      fieldOf('What happened?', what),
      fieldOf('How can we reach you? (optional)', contact),
      h('div', { className: 'field' }, h('span', { textContent: 'What to include' }), includes)),
    h('details', { className: 'raw', id: 'report-whole' },
      h('summary', { textContent: 'Show the whole report' }),
      plainWords,
      h('div', { className: 'raw-head' }, rawSize),
      raw),
    h('div', { className: 'actions' }, copyButton, sendButton),
    disclosure,
    status,
    h('h2', { className: 'group-label', textContent: 'Sent reports' }),
    sentList,
    tests))

  /** A Delete button that asks twice: the first click arms it, the second deletes. */
  function deleteButton (row: SentRow, showError: (text: string) => void): HTMLButtonElement {
    let armedTimer: ReturnType<typeof setTimeout> | undefined
    const button = h('button', { className: 'btn danger small', type: 'button', textContent: 'Delete from server' })
    const disarm = (): void => { armedTimer = undefined; button.classList.remove('armed'); button.textContent = 'Delete from server' }
    button.onclick = () => {
      showError('')
      if (armedTimer === undefined) {
        button.classList.add('armed')
        button.textContent = 'Click again to delete'
        armedTimer = setTimeout(disarm, ARM_MS)
        return
      }
      clearTimeout(armedTimer)
      button.disabled = true
      void state.erase(row.reportId).then((problem) => {
        if (problem === null) return
        button.disabled = false
        disarm()
        showError(problem)
      })
    }
    return button
  }

  function drawSent (rows: readonly SentRow[]): void {
    if (rows.length === 0) {
      replaceChildren(sentList, h('p', { className: 'muted', id: 'report-sent-empty', textContent: 'You have not sent a report from this computer.' }))
      return
    }
    const error = h('p', { className: 'banner error', role: 'alert', hidden: true })
    const showError = (text: string): void => { error.textContent = text; error.hidden = text === '' }
    const items = rows.map((row) => {
      const item = h('div', { className: 'row sent-row' },
        h('div', { className: 'sent-text' },
          h('span', { className: 'sent-summary', textContent: row.summary === '' ? '(no description)' : row.summary }),
          h('span', { className: 'hint' }, `${when(row.at)} · `, h('code', { textContent: row.reportId }))),
        deleteButton(row, showError))
      item.dataset['reportId'] = row.reportId
      return item
    })
    replaceChildren(sentList, h('div', { className: 'card' }, ...items), error)
  }

  let drawnSent = ''
  let shownOutcome: unknown = null
  let drawnChoices = ''
  let drawnDetails = ''
  /** A box and the text it adds, for each integration that offers one. Drawn again only when the list changes, so a tick is never undone by a redraw. */
  let detailRows: ReadonlyArray<{ readonly id: string, readonly row: HTMLElement, readonly input: HTMLInputElement, readonly shown: HTMLElement }> = []

  function render (): void {
    const { info, choices, preview, outcome } = state
    loadError.hidden = !state.failed
    privateNote.hidden = info?.private !== true
    const choicesKey = JSON.stringify([info?.crashes ?? [], info?.problems ?? []])
    if (choicesKey !== drawnChoices) {
      drawnChoices = choicesKey
      const noticed = info?.problems ?? []
      const crashes = info?.crashes ?? []
      replaceChildren(crashSelect,
        h('option', { value: '', textContent: 'Nothing in particular' }),
        noticed.length > 0 && h('optgroup', { label: 'Noticed this session' }, ...noticed.map((row) => choice('problem', row.id, problemLabel(row)))),
        crashes.length > 0 && h('optgroup', { label: 'Crashes' }, ...crashes.map((row) => choice('crash', row.id, crashLabel(row)))))
    }
    crashSelect.value = choices.problemId ?? choices.crashId ?? ''
    if (what.value !== choices.description) what.value = choices.description
    if (contact.value !== choices.contact) contact.value = choices.contact
    if (info !== null) { what.maxLength = info.limits.description; contact.maxLength = info.limits.contact }
    diagnostics.input.checked = choices.diagnostics
    diagnostics.hint.textContent = state.problem === undefined ? diagnosticsHint : `${diagnosticsHint} It marks the problem you chose: leave it unticked and the report does not say which problem it is about.`
    log.input.checked = choices.log
    const crash = state.crash
    page.row.hidden = crash === undefined || !crash.hasPage
    page.input.checked = choices.page
    dump.row.hidden = crash === undefined || crash.dumpBytes === null
    dump.input.checked = choices.dump
    dump.label.textContent = crash?.dumpBytes == null ? 'The crash dump' : `The crash dump (${formatSize(crash.dumpBytes)})`
    agentTask.row.hidden = info?.agent?.task !== true
    agentTask.input.checked = choices.agentTask
    agentInstalled.hidden = info?.agent?.installed !== true
    const taskShown = choices.agentTask ? preview?.agentTask ?? null : null
    agentShown.hidden = taskShown === null
    agentShown.textContent = taskShown ?? ''
    const offered = info?.details ?? []
    const detailKey = JSON.stringify(offered)
    if (detailKey !== drawnDetails) {
      drawnDetails = detailKey
      detailRows = offered.map(({ id, name }) => {
        const tick = box(`report-detail-${id}`, `Details from ${name}`, 'What this integration would add, in its own words, under what you wrote. It is shown in full below before anything is sent.')
        const shown = h('pre', { className: 'raw-body task-shown', id: `report-detail-text-${id}`, tabIndex: 0, hidden: true, textContent: '' })
        tick.input.addEventListener('change', () => { state.set({ details: tick.input.checked ? [...state.choices.details, id] : state.choices.details.filter((each) => each !== id) }) })
        return { id, row: tick.row, input: tick.input, shown }
      })
      replaceChildren(details, ...detailRows.flatMap((each) => [each.row, each.shown]))
    }
    for (const each of detailRows) {
      each.input.checked = choices.details.includes(each.id)
      const text = each.input.checked ? preview?.details?.find((block) => block.id === each.id)?.text ?? null : null
      each.shown.hidden = text === null
      each.shown.textContent = text ?? ''
    }
    const plain = preview?.plain ?? []
    plainWords.hidden = plain.length === 0
    replaceChildren(plainWords, ...plain.flatMap(({ title, lines }) => [
      h('p', { className: 'hint', textContent: `${title}, in plain words:` }),
      h('ul', { className: 'plain-words' }, ...lines.map((line) => h('li', { textContent: line })))
    ]))
    raw.textContent = preview?.text ?? ''
    rawSize.textContent = preview === null ? '' : `${formatSize(preview.bytes)} as sent`
    sendButton.disabled = !state.canSend
    sendButton.textContent = state.sending ? 'Sending…' : 'Send report'
    copyButton.disabled = preview?.sendable !== true
    sendButton.title = preview?.sendable === false ? 'Say what happened first' : ''
    if (outcome === null) {
      replaceChildren(status)
    } else if (outcome.kind === 'sent') {
      const idButton = h('button', { className: 'link-btn', type: 'button', id: 'report-copy-id', textContent: 'Copy ID' })
      idButton.onclick = () => { void state.copyId(outcome.reportId).then((ok) => { flash(idButton, 'Copy ID', ok ? 'Copied' : 'Could not copy') }) }
      replaceChildren(status, h('div', { className: 'banner ok', id: 'report-sent-banner' }, 'Sent. Report ID ', h('code', { id: 'report-id', textContent: outcome.reportId }), ' ', idButton))
    } else {
      replaceChildren(status, h('div', { className: 'banner error', role: 'alert', id: 'report-failed', textContent: outcome.text }))
    }
    // The answer sits below the buttons, which may be off the screen: bring it into view once.
    if (outcome !== shownOutcome) { shownOutcome = outcome; if (outcome !== null) status.scrollIntoView({ block: 'nearest' }) }
    const sentKey = JSON.stringify(info?.sent ?? [])
    if (sentKey !== drawnSent && info !== null) { drawnSent = sentKey; drawSent(info.sent) }
  }

  state.onChange(render)
  render()
}
