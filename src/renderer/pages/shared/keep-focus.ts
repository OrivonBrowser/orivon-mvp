// A page that redraws by replacing its nodes puts the keyboard back where it was: each control a person can reach
// carries a `data-focus` key that stays the same across redraws, and the new control with the old one's key takes it.

/** Runs `draw`, then focuses the control under `root` whose `data-focus` matches the one that had the keyboard. */
export function redrawKeepingFocus (root: ParentNode, draw: () => void): void {
  const key = (document.activeElement as HTMLElement | null)?.dataset?.['focus']
  draw()
  if (key === undefined) return
  const find = (wanted: string): HTMLElement | null => root.querySelector<HTMLElement>(`[data-focus="${CSS.escape(wanted)}"]`)
  // A served copy of a row (`<id>\n<key>\n@<group>:switch`) is gone once the group no longer draws it (its row removed, or no longer providing the group's code): the keyboard goes to the row's home copy.
  const home = key.replace(/\n@[^:]*(?=:|$)/, '')
  const target = find(key) ?? (home === key ? null : find(home))
  target?.focus({ preventScroll: true })
}
