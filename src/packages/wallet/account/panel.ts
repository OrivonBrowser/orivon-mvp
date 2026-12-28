// The Account's panel page: the person's setup (the accounts it keeps, a new one, an import, a back-up) and, drawn inside a signing sheet, one line. It shares the host's session, so it reads the
// accounts from the same storage and opens a phrase with `orivonPanel.secrets`, which is answered for this Account alone. A recovery phrase is drawn here and nowhere else, only while the person has
// asked to see it, and the page removes it when they hide it or the sheet ends.
import { createBook } from './book.js'
import { HOST_CHANNEL, isMemoryImported } from './channel.js'
import { BACKUP_WORDS, MEMORY_IMPORTED_WORDS, MEMORY_REFUSED_WORDS, MARK_NOT_SAVED_WORDS, NOT_OPENED_WORDS, NO_KEYRING_WORDS, SIGNING_WORDS, accountLine, madeWords } from './panel-model.js'
import { indexedDbStore } from './store.js'
import type { StoredAccount } from './store.js'

interface Panel {
  readonly context: () => Promise<unknown>
  readonly secrets: Parameters<typeof createBook>[0]['secrets']
  readonly onClose: (listener: () => void) => () => void
}

const panel = (window as unknown as { orivonPanel?: Panel }).orivonPanel
const notice = document.getElementById('notice') as HTMLElement
const list = document.getElementById('accounts') as HTMLElement
const forms = document.getElementById('forms') as HTMLElement
const ANSWER_WAIT_MS = 5_000

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', attributes: Record<string, string> = {}): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag)
  element.textContent = text
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  return element
}

/** Hands `phrase` to the host to keep in memory, and resolves with whether it took it; false when the host does not answer. */
async function keepInHost (phrase: string, label: string): Promise<boolean> {
  const channel = new BroadcastChannel(HOST_CHANNEL)
  const nonce = globalThis.crypto.randomUUID()
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => { resolve(false) }, ANSWER_WAIT_MS)
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (!isMemoryImported(event.data) || event.data.nonce !== nonce) return
        clearTimeout(timer)
        resolve(event.data.ok)
      }
      channel.postMessage({ type: 'import-memory', nonce, phrase, label })
    })
  } finally {
    channel.close()
  }
}

async function start (): Promise<void> {
  if (panel === undefined) return
  if (await panel.context() !== null) {
    notice.textContent = SIGNING_WORDS
    return
  }
  const book = createBook({ store: indexedDbStore(), secrets: panel.secrets })
  let shown: HTMLElement | undefined
  const hide = (): void => { shown?.remove(); shown = undefined }
  panel.onClose(hide)

  async function draw (message?: string): Promise<void> {
    hide()
    notice.textContent = message ?? (await book.sealsNow() ? '' : NO_KEYRING_WORDS)
    list.replaceChildren(...(await book.accounts()).map(row))
  }

  function row (account: StoredAccount): HTMLElement {
    const show = make('button', 'Show recovery phrase', { type: 'button' })
    show.onclick = () => {
      void book.phraseOf(account.id).then((outcome) => {
        hide()
        if (!outcome.ok) { notice.textContent = NOT_OPENED_WORDS; return }
        const done = make('button', 'I wrote it down', { type: 'button' })
        done.onclick = () => { void book.markBackedUp(account.id).then(async () => { await draw() }, () => { notice.textContent = MARK_NOT_SAVED_WORDS }) }
        const close = make('button', 'Hide', { type: 'button' })
        close.onclick = hide
        shown = make('div', '', { role: 'group', 'aria-label': 'Recovery phrase' })
        shown.append(make('p', BACKUP_WORDS, { class: 'muted' }), make('div', outcome.phrase, { class: 'phrase' }), done, close)
        list.querySelector(`[data-id="${CSS.escape(account.id)}"]`)?.append(shown)
      })
    }
    const item = make('li', '', { 'data-id': account.id })
    item.append(make('strong', account.label), make('div', accountLine(account), { class: 'muted' }), show)
    return item
  }

  const label = make('input', '', { type: 'text', 'aria-label': 'Account name', placeholder: 'Account name', maxlength: '60' })
  const create = make('button', 'Create an account', { type: 'button' })
  create.onclick = () => { void book.create(label.value).then(async (outcome) => { await draw(madeWords(outcome, 'created')) }) }
  const phrase = make('textarea', '', { 'aria-label': 'Recovery phrase to import', placeholder: 'Recovery phrase to import', rows: '3', autocomplete: 'off', spellcheck: 'false' })
  const import_ = make('button', 'Import this phrase', { type: 'button' })
  import_.onclick = () => {
    const typed = phrase.value
    phrase.value = ''
    void (async () => {
      if (await book.sealsNow()) { await draw(madeWords(await book.importPhrase(typed, label.value), 'imported')); return }
      await draw(await keepInHost(typed, label.value) ? MEMORY_IMPORTED_WORDS : MEMORY_REFUSED_WORDS)
    })()
  }
  forms.append(make('h2', 'New account'), label, create, make('h2', 'Import a recovery phrase'), phrase, import_)
  await draw()
}

void start()
