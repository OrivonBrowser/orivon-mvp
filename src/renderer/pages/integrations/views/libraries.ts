// The Libraries list: the shared copies of libraries this computer holds, drawn from the store rather than from the registry's
// rows (a library is a cache keyed by its hash, with no state and no switch). Each reads its name and version, how many Web3sites
// use it, its size and the start of its hash, and is removed with two presses: a kept site keeps its linked file, and the copy is kept again at its next load.
import { h, replaceChildren } from '../../shared/dom.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { UNUSABLE_WORDS, isEmptyStore, libraryFacts, librariesNotice, removeLibraryWords, removedUnlistedWords, unlistedWords } from '../library-words.js'
import type { LibrariesStatus, LibraryRow } from '../library-words.js'
import type { PageContext, Reply, Snapshot, TypeInfo, TypeView } from '../types.js'
import { command } from './command.js'
import { isArmed, press } from './two-press.js'

type Answer = Reply | { readonly ok: true, readonly libraries: readonly LibraryRow[], readonly status?: LibrariesStatus }

const removeKey = (row: LibraryRow): string => `library:${row.sha256}`

function removeButton (row: LibraryRow, ctx: PageContext, removed: () => void, acted: () => void): HTMLElement {
  const armed = isArmed(removeKey(row))
  const button = h('button', {
    className: armed ? 'btn danger small armed' : 'btn danger small',
    type: 'button',
    textContent: removeLibraryWords(armed),
    onclick: () => { acted(); press(removeKey(row), () => { command(ctx, 'removeLibrary', { sha256: row.sha256 }, removed) }) }
  })
  button.setAttribute('aria-label', armed ? `Confirm removing ${row.name}` : `Remove ${row.name}`)
  button.dataset['focus'] = `${removeKey(row)}:remove`
  return button
}

const UNLISTED_KEY = 'library:unlisted'

/** The copies the list does not show, and the one button that removes them all, behind two presses. */
function unlistedBlock (words: NonNullable<ReturnType<typeof unlistedWords>>, ctx: PageContext, removed: (reply: Reply) => void, acted: () => void): HTMLElement {
  const armed = isArmed(UNLISTED_KEY)
  const button = h('button', {
    className: armed ? 'btn danger small armed' : 'btn danger small',
    type: 'button',
    textContent: words.button(armed),
    onclick: () => { acted(); press(UNLISTED_KEY, () => { command(ctx, 'removeUnlistedLibraries', {}, removed) }) }
  })
  button.dataset['focus'] = `${UNLISTED_KEY}:remove`
  return h('div', { className: 'empty-state compact', role: 'status' },
    h('strong', { textContent: words.title }),
    h('p', { className: 'muted', textContent: words.text }),
    ctx.isPrivate ? null : button)
}

function libraryItem (row: LibraryRow, ctx: PageContext, removed: () => void, acted: () => void): HTMLElement {
  const facts = h('span', { className: 'row-origin', textContent: libraryFacts(row) })
  facts.title = `sha256:${row.sha256}`
  return h('li', { className: row.unusable === true ? 'irow library-row unusable' : 'irow library-row' },
    serviceIcon(row.icon, row.name, 'row-tile', 'div'),
    h('div', { className: 'row-main' },
      h('span', { className: 'row-name library-name', textContent: `${row.name} ${row.version}` }),
      facts,
      row.unusable === true ? h('span', { className: 'row-origin library-unusable', textContent: UNUSABLE_WORDS }) : null),
    ctx.isPrivate ? null : removeButton(row, ctx, removed, acted))
}

export function librariesView (): TypeView {
  /** The rows last drawn and the snapshot they were asked against: the same snapshot needs no new ask. */
  let held: { readonly snapshot: Snapshot, readonly rows: readonly LibraryRow[], readonly status: LibrariesStatus | undefined } | null = null
  let latest = 0
  /** What the last Remove all did, said under the title until the person acts on the list again or leaves it. */
  let removal: string | undefined
  const acted = (): void => { removal = undefined }

  function ask (ctx: PageContext): void {
    const turn = ++latest
    const asked = ctx.snapshot
    void ctx.request<Answer | undefined>('libraries').then((answer) => {
      if (turn !== latest) return
      const listed = answer !== undefined && answer.ok && 'libraries' in answer ? answer : undefined
      held = { snapshot: asked, rows: listed?.libraries ?? [], status: listed?.status }
      ctx.repaint()
    })
  }

  return {
    render: (root: HTMLElement, info: TypeInfo, ctx: PageContext) => {
      if (held === null || held.snapshot !== ctx.snapshot) ask(ctx)
      const rows = held?.rows
      const notice = rows === undefined ? undefined : librariesNotice(held?.status)
      const unlisted = rows === undefined ? undefined : unlistedWords(held?.status)
      replaceChildren(root,
        h('h2', { className: 'type-title', textContent: info.label }),
        h('p', { className: 'type-blurb', textContent: info.blurb }),
        notice === undefined
          ? null
          : h('div', { className: 'empty-state compact', role: 'status' },
            h('strong', { textContent: notice.title }),
            h('p', { className: 'muted', textContent: notice.text })),
        // Said to a screen reader once, through the page's live region (`announce`); the line is for the eyes.
        removal === undefined ? null : h('p', { className: 'muted', textContent: removal }),
        unlisted === undefined ? null : unlistedBlock(unlisted, ctx, (reply) => { removal = removedUnlistedWords(reply); ctx.announce(removal); ask(ctx) }, acted),
        rows === undefined
          ? null
          : rows.length > 0
            ? h('ul', { className: 'rows', role: 'list', ariaLabel: info.label }, ...rows.map((row) => libraryItem(row, ctx, () => { ask(ctx) }, acted)))
            : isEmptyStore(rows, held?.status)
              ? h('div', { className: 'empty-state compact' },
                h('strong', { textContent: 'Nothing here yet' }),
                h('p', { className: 'muted', textContent: 'A library is kept the first time a Web3site you keep offline loads one.' }))
              : null)
    },
    leave: () => { held = null; latest += 1; removal = undefined }
  }
}
