// The panel stays on its extension's pages: a navigation of the panel itself that leaves them is handed to `open`. A frame
// inside the panel goes where it is sent, so the redirect of a website the panel embeds stays in its frame. Pure.

export interface PanelNavigation {
  readonly preventDefault: () => void
  readonly isMainFrame?: boolean
}

export function keepPanelOnExtension (prefix: string, open: (target: string) => void): (event: PanelNavigation, target: string) => void {
  return (event, target) => {
    if (event.isMainFrame === false || target.startsWith(prefix)) return
    event.preventDefault()
    open(target)
  }
}
