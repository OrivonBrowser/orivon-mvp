// Dragging bookmark rows to reorder them or file them in a folder, on the shared list drag. What is added here is the
// folder tree beside the list: a folder in it takes a drop inside, as a folder row does, unless the drag holds it.
import { installListDrag } from '../shared/drag-list.js'
import type { DropTarget } from '../shared/drag-list.js'

export interface DragHost {
  /** The scrolling box the list is in: the drop line is placed inside it. */
  readonly pane: HTMLElement
  readonly tree: HTMLElement
  /** False while a search, an edit or a dialog has the page: nothing drags then. */
  enabled: () => boolean
  /** The rows that move when `id` is dragged: the chosen ones if it is among them, else it alone (and it becomes the choice). */
  grab: (id: string) => string[]
  /** The folders a drag of `ids` may not be dropped in: themselves and what is inside them. */
  blocked: (ids: readonly string[]) => ReadonlySet<string>
  folderIds: () => ReadonlySet<string>
  /** `parent` null: the folder the list shows. */
  drop: (ids: readonly string[], parent: string | null, index: number | undefined) => void
  /** A drag is over, dropped or not, and the page is no longer busy with it. */
  onEnd: () => void
}

export function installDrag (host: DragHost): void {
  let blocked: ReadonlySet<string> = new Set()
  installListDrag({
    pane: host.pane,
    rows: () => [...host.pane.querySelectorAll<HTMLElement>('.bm-row[data-id]')],
    idOf: (row) => row.dataset['id'] ?? '',
    enabled: host.enabled,
    grab: host.grab,
    folder: (row) => row.dataset['kind'] === 'folder',
    canEnter: (id) => !blocked.has(id),
    onStart: (ids) => { blocked = host.blocked(ids) },
    over: (x, y) => {
      const treeItem = document.elementFromPoint(x, y)?.closest<HTMLElement>('.tree-item') ?? null
      if (treeItem === null || !host.tree.contains(treeItem)) return undefined
      const id = treeItem.dataset['id'] ?? ''
      return host.folderIds().has(id) && !blocked.has(id) ? { kind: 'into', id, mark: treeItem } : null
    },
    drop: (ids, landing: DropTarget) => {
      if (landing.kind === 'into') host.drop(ids, landing.id, undefined)
      else host.drop(ids, null, landing.index)
    },
    onEnd: host.onEnd
  })
}
