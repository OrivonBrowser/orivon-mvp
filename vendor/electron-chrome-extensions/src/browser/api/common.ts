import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import { BaseWindow, BrowserWindow, nativeImage } from 'electron'
import { matchesGlob } from '../glob'

export interface TabContents extends Electron.WebContents {
  favicon?: string
}

export type ContextMenuType =
  | 'all'
  | 'page'
  | 'frame'
  | 'selection'
  | 'link'
  | 'editable'
  | 'image'
  | 'video'
  | 'audio'
  | 'launcher'
  | 'browser_action'
  | 'page_action'
  | 'action'

/**
 * Get the extension's properly typed Manifest.
 *
 * I can't seem to get TS's merged type declarations working so I'm using this
 * instead for now.
 */
export const getExtensionManifest = (extension: Electron.Extension): chrome.runtime.Manifest =>
  extension.manifest

export const getExtensionUrl = (extension: Electron.Extension, uri: string) => {
  try {
    return new URL(uri, extension.url).href
  } catch {}
}

export const validateExtensionUrl = (url: string, extension: Electron.Extension) => {
  try {
    url = new URL(url, extension.url).href
  } catch (e) {
    throw new Error('Invalid URL')
  }

  if (url.startsWith('chrome:') || url.startsWith('javascript:')) {
    throw new Error('Invalid URL')
  }

  return url
}

export const resolveExtensionPath = (
  extension: Electron.Extension,
  uri: string,
  requestPath?: string,
) => {
  // Resolve any relative paths.
  const relativePath = path.join(requestPath || '/', uri)
  const resPath = path.join(extension.path, relativePath)

  // prevent any parent traversals
  if (!resPath.startsWith(extension.path)) return

  return resPath
}

export const validateExtensionResource = async (extension: Electron.Extension, uri: string) => {
  const resPath = resolveExtensionPath(extension, uri)
  if (!resPath) return

  try {
    await fs.stat(resPath)
  } catch {
    return // doesn't exist
  }

  return resPath
}

export enum ResizeType {
  Exact,
  Up,
  Down,
}

export const matchSize = (
  imageSet: { [key: number]: string },
  size: number,
  match: ResizeType,
): string | undefined => {
  // TODO: match based on size
  const first = parseInt(Object.keys(imageSet).pop()!, 10)
  return imageSet[first]
}

/** Gets the relative path to the extension's default icon. */
export const getIconPath = (
  extension: Electron.Extension,
  iconSize: number = 32,
  resizeType = ResizeType.Up,
) => {
  const manifest = getExtensionManifest(extension)
  const { icons } = manifest

  const default_icon: chrome.runtime.ManifestIcons | undefined = (
    manifest.manifest_version === 3 ? manifest.action : manifest.browser_action
  )?.default_icon

  if (typeof default_icon === 'string') {
    const iconPath = default_icon
    return iconPath
  } else if (typeof default_icon === 'object') {
    const iconPath = matchSize(default_icon, iconSize, resizeType)
    return iconPath
  } else if (typeof icons === 'object') {
    const iconPath = matchSize(icons, iconSize, resizeType)
    return iconPath
  }
}

export const getIconImage = (extension: Electron.Extension) => {
  const iconPath = getIconPath(extension)
  const iconAbsolutePath = iconPath && resolveExtensionPath(extension, iconPath)
  return iconAbsolutePath ? nativeImage.createFromPath(iconAbsolutePath) : undefined
}

/**
 * @see https://developer.chrome.com/extensions/match_patterns
 * Orivon patch (UPSTREAM.md patch 72): a linear-time glob, not a regex built from the extension's own pattern.
 */
// Orivon patch (UPSTREAM.md patch 79): the embedder reads a match pattern as Chrome does; the glob is left for a
// text that is not one, and for tab titles.
type UrlPatternMatcher = (pattern: string, url: string) => boolean | undefined
let gUrlPatternMatcher: UrlPatternMatcher | undefined

export function setUrlPatternMatcher (matcher: UrlPatternMatcher): void {
  gUrlPatternMatcher = matcher
}

export const matchesPattern = (pattern: string, url: string) =>
  pattern === '<all_urls>' || (gUrlPatternMatcher?.(pattern, url) ?? matchesGlob(pattern, url))

export const matchesTitlePattern = (pattern: string, title: string) => matchesGlob(pattern, title)

export const getAllWindows = () => [...BaseWindow.getAllWindows(), ...BrowserWindow.getAllWindows()]
