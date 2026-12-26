// The picture of an extension's button, served as PNG for the address the toolbar asks for.
import { realpathSync } from 'node:fs'
import { isAbsolute, join, posix, relative, sep } from 'node:path'
import { nativeImage } from 'electron'
import { ICON_HOST } from '../messages.js'
import { valueFor, type Action, type IconSource } from './action-values.js'

/** The `match` that prefers a smaller picture to a larger one; any other prefers a larger one. */
const SMALLER = 2

/** The sources of an icon, the one that fits `size` best first. */
export function bySize (icon: IconSource, size: number, match: number): string[] {
  const sizes = Object.keys(icon).map(Number).sort((a, b) => a - b)
  const larger = sizes.filter((each) => each >= size)
  const smaller = sizes.filter((each) => each < size).reverse()
  const order = match === SMALLER
    ? [...sizes.filter((each) => each <= size).reverse(), ...sizes.filter((each) => each > size)]
    : [...larger, ...smaller]
  return order.flatMap((each) => icon[each] ?? [])
}

const inside = (root: string, file: string): boolean => {
  const way = relative(root, file)
  return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way)
}

/** The file `path` names in the extension's folder `root`; undefined for one that is absent or lies elsewhere. */
export function fileInExtension (root: string, extensionId: string, path: string): string | undefined {
  let local = path
  const own = `chrome-extension://${extensionId}/`
  try {
    if (path.startsWith(own)) local = decodeURIComponent(new URL(path).pathname)
    // Normalised from the root, `..` cannot climb above it, whichever slash it was written with.
    const file = join(root, posix.normalize(`/${local.replaceAll('\\', '/')}`))
    // A link inside the folder must not lead out of it either.
    const real = realpathSync(file)
    return inside(realpathSync(root), real) ? real : undefined
  } catch {
    return undefined
  }
}

function pngOf (root: string, extensionId: string, source: string): Buffer | undefined {
  let image
  if (source.startsWith('data:')) {
    image = nativeImage.createFromDataURL(source)
  } else {
    const file = fileInExtension(root, extensionId, source)
    if (file === undefined) return undefined
    image = nativeImage.createFromPath(file)
  }
  return image.isEmpty() ? undefined : image.toPNG()
}

const none = (): Response => new Response(null, { status: 400 })

/** `find` answers the button and folder of an extension loaded in this session. */
export function iconResponse (address: URL, find: (id: string) => { action: Action, root: string } | undefined): Response {
  try {
    const [, id = '', size, match] = address.pathname.split('/')
    const found = address.host === ICON_HOST ? find(id) : undefined
    if (found === undefined) return none()
    const tab = Number(address.searchParams.get('tabId') ?? -1)
    const icon = valueFor(found.action, 'icon', Number.isInteger(tab) && tab > 0 ? tab : undefined) ?? found.action.defaults.icon
    if (icon === undefined) return none()
    for (const source of bySize(icon, Number(size) || 32, Number(match) || 1)) {
      const png = pngOf(found.root, id, source)
      if (png !== undefined) return new Response(new Uint8Array(png), { status: 200, headers: { 'content-type': 'image/png' } })
    }
    return none()
  } catch (error) {
    console.error('[extensions] could not serve a toolbar icon:', error)
    return new Response(null, { status: 500 })
  }
}
