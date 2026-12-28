// The picture an extension's entries carry in the page's menu: the one of its button, read from its own folder.
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { nativeImage } from 'electron'
import type { Extension, NativeImage } from 'electron'

function largest (icons: unknown): unknown {
  if (typeof icons === 'string') return icons
  if (typeof icons !== 'object' || icons === null) return undefined
  const sizes = Object.keys(icons).map(Number).filter(Number.isFinite)
  return sizes.length === 0 ? undefined : (icons as Record<string, unknown>)[String(Math.max(...sizes))]
}

/** The icon's file, undefined when the manifest names none inside the extension's folder. */
export function iconFile (extension: Extension): string | undefined {
  const manifest = extension.manifest as Record<string, any>
  const button = manifest.manifest_version === 3 ? manifest.action : manifest.browser_action
  const name = largest(button?.default_icon) ?? largest(manifest.icons)
  if (typeof name !== 'string') return undefined
  const file = resolve(extension.path, name.replace(/^[/\\]+/, ''))
  const inside = relative(extension.path, file)
  return inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside) ? undefined : file
}

export function menuIcon (extension: Extension): NativeImage | undefined {
  const file = iconFile(extension)
  if (file === undefined) return undefined
  const image = nativeImage.createFromPath(file)
  return image.isEmpty() ? undefined : image.resize({ width: 16, height: 16 })
}
