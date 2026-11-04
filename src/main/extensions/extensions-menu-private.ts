// What the Extensions menu leaves out for an extension that is not the person's to remove here: removing one in a private
// window, whose extensions are copies nothing is saved back from, and removing the extension the build ships anywhere.
import { isBuiltInExtension } from '../integrations/builtins/extensions.js'
import type { MenuRowContext } from './extensions-menu-points.js'

/** `locked` on a row makes the page leave out the lines that change the installed extension. */
export const lockedRowPart = (id: string, ctx: MenuRowContext): Record<string, unknown> => (ctx.win.services.isPrivate || isBuiltInExtension(id) ? { locked: true } : {})
