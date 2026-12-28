# `toolbar-actions/`: the toolbar's extension buttons

`<browser-action-list partition="...">` draws one button for each extension action of the session it names, and sends a
click to the main process. `src/preload/shell.ts` calls `define.ts` for the toolbar's own page, and for no other.

| File | Holds |
|---|---|
| `define.ts` | The preload's side: the closures for the four toolbar calls, and the call into the page |
| `elements.ts` | The element. One self-contained function: it reaches the page's main world as source text |
| `style.ts` | The buttons' own look, which the toolbar page restyles through `::part()` |

**Depends on** `electron` and [`messages.ts`](../../main/extension-platform/messages.ts), a leaf of names and types.
**Must never** hand the page `ipcRenderer`, or import broker or main-process code. The page's messages are checked by the
main process, not here.

The tests draw into `tests/fake-dom.ts`. The page reads this DOM from outside: a button's `id`, `.action`, `part`, `tab` and
`partition` are what the toolbar's stylesheet, `src/main/extensions/` and the end-to-end specs find.
