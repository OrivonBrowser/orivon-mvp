// Which 'Uses from your browser' line has its list of providers open. Kept here, not in a view, so a redraw that lands
// while the person reads the list draws it still open.
let open: string | null = null

export const isChoosing = (key: string): boolean => open === key

export function toggleChoosing (key: string, repaint: () => void): void {
  open = open === key ? null : key
  repaint()
}

export function stopChoosing (): void {
  open = null
}
