// The window's side of a popup when the shell supplies none: on top of the window's views, under the button.
import type { PopupHost } from '../types.js'

const GAP = 5

export const plainPopupHost: PopupHost = {
  mount: (parent, view) => { parent.contentView.addChildView(view) },
  unmount: (parent, view) => { parent.contentView.removeChildView(view) },
  place: (_parent, view, { anchorRect, alignment, size }) => {
    const x = alignment?.includes('right') === true ? anchorRect.x : anchorRect.x + anchorRect.width - size.width
    const y = alignment?.includes('top') === true ? anchorRect.y - size.height - GAP : anchorRect.y + anchorRect.height + GAP
    view.setBounds({ x: Math.floor(x), y: Math.floor(y), width: size.width, height: size.height })
  }
}
