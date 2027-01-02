# `src/renderer/newtab/home/`: the featured apps of the new tab

Home with its grid, the dock, folders, the screens of all apps and the list of them. Everything a person arranges here is theirs to keep: main stores it
([`src/main/newtab/featured-state.ts`](../../../main/newtab/README.md)), and this page is the only thing that changes it.

| File | What it is |
|---|---|
| `start.ts` | `startHome`: wires the rest together. Holds what the person arranged, makes each change, tells main and offers Undo |
| `arrangement.ts` | What is arranged, as a plain value, and every change to it. No page |
| `grid.ts` | The Home grid's arithmetic: cells counted from the middle of the window, the nearest free one, stepping aside. No page |
| `drop-target.ts` | Where a held thing would go if it were let go now, on Home and in the dock. No page |
| `plan.ts` | How much fits: the dock, the All apps screens, the rows of the list. No page |
| `drag.ts` | Picking a thing up with the pointer or the keyboard and carrying it; knows nothing of where things go |
| `strip.ts` | The screens side by side, the words and arrows that move them, and the drift of the picture |
| `shelves.ts` | Draws Home and the dock |
| `all-apps.ts` | Draws the All apps screens and the list |
| `popups.ts` | The menu of an app, an open folder, the line that says what happened |
| `tiles.ts` | What an app and a folder look like, everywhere |
| `home.css`, `all-apps.css` | Their styles |

**A stored place is never changed by the window.** `placeAll` finds each thing a cell for the window as it is; only a move by the person writes a new one. So a small window shows an app
elsewhere, and a large one shows it where it was left.

**The pointer is measured against what does not move.** The dock's places are worked out from its middle and its count, not read from the page, because the gap that opens for a held app moves the others.

**May import:** `../featured.ts`, `../featured-model.ts`, `../../icons.ts`. **Must never import** main's code at run time: what it asks of main is `HomeShell`, served by `src/preload/newtab.ts`.
