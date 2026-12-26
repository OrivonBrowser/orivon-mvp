// Orivon patch: see types.ts's own doc on this reference (UPSTREAM.md patch 6).
/// <reference types="chrome" />
import * as fs from 'node:fs'
import * as path from 'node:path'
import debug from 'debug'
import { app, BrowserWindow, ipcMain, nativeImage } from 'electron'
import type { NativeImage, Session } from 'electron'
import { fetch } from './utils'

import {
  ExtensionInstallStatus,
  MV2DeprecationStatus,
  Result,
  WebGlStatus,
} from '../common/constants'
import { installExtension, uninstallExtension } from './installer'
import type { ExtensionId, WebStoreState } from './types'

const d = debug('electron-chrome-web-store:api')

const WEBSTORE_URL = 'https://chromewebstore.google.com'

// Orivon patch: `senderFrame.origin.startsWith(WEBSTORE_URL)` also accepts
// `https://chromewebstore.google.com.evil.com` -- an exact match, and a
// requirement that the call came from the page's own top frame (never a
// frame a compromised or malicious page on chromewebstore.google.com's own
// origin embedded), closes it. Exported so a unit test can drive it with a
// plain object shaped like Electron.WebFrameMain, with no real Electron
// process (src/main/extensions/tests/store-origin.test.ts).
export function isWebStoreFrame(frame: Electron.WebFrameMain | null | undefined): boolean {
  if (!frame || frame.isDestroyed()) return false
  // A frame's own `.top` is itself when it IS the top frame (the same
  // shape as a web page's `window.top === window`); `.parent` is what
  // Electron documents as null there instead.
  return frame.origin === WEBSTORE_URL && frame.top === frame
}

// Orivon patch 15: the page names the icon and it is read before the person is asked, so only the
// store's own picture hosts (or the picture itself, as data:) are ever asked.
const ICON_HOSTS = ['.googleusercontent.com', '.gstatic.com']
function isStoreIconUrl(url: URL): boolean {
  if (url.protocol === 'data:') return true
  if (url.protocol !== 'https:') return false
  return url.origin === WEBSTORE_URL || ICON_HOSTS.some((host) => url.hostname.endsWith(host))
}

function getExtensionInfo(ext: Electron.Extension) {
  const manifest: chrome.runtime.Manifest = ext.manifest
  return {
    description: manifest.description || '',
    enabled: !manifest.disabled,
    homepageUrl: manifest.homepage_url || '',
    hostPermissions: manifest.host_permissions || [],
    icons: Object.entries(manifest?.icons || {}).map(([size, url]) => ({
      size: parseInt(size),
      url: `chrome://extension-icon/${ext.id}/${size}/0`,
    })),
    id: ext.id,
    installType: 'normal',
    isApp: !!manifest.app,
    mayDisable: true,
    name: manifest.name,
    offlineEnabled: !!manifest.offline_enabled,
    optionsUrl: manifest.options_page
      ? `chrome-extension://${ext.id}/${manifest.options_page}`
      : '',
    permissions: manifest.permissions || [],
    shortName: manifest.short_name || manifest.name,
    type: manifest.app ? 'app' : 'extension',
    updateUrl: manifest.update_url || '',
    version: manifest.version,
  }
}

function getExtensionInstallStatus(
  state: WebStoreState,
  extensionId: ExtensionId,
  manifest?: chrome.runtime.Manifest,
) {
  if (manifest && manifest.manifest_version < state.minimumManifestVersion) {
    return ExtensionInstallStatus.DEPRECATED_MANIFEST_VERSION
  }

  if (state.denylist?.has(extensionId)) {
    return ExtensionInstallStatus.BLOCKED_BY_POLICY
  }

  if (state.allowlist && !state.allowlist.has(extensionId)) {
    return ExtensionInstallStatus.BLOCKED_BY_POLICY
  }

  const sessionExtensions = state.session.extensions || state.session
  const extensions = sessionExtensions.getAllExtensions()
  const extension = extensions.find((ext) => ext.id === extensionId)

  if (!extension) {
    return ExtensionInstallStatus.INSTALLABLE
  }

  if (extension.manifest.disabled) {
    return ExtensionInstallStatus.DISABLED
  }

  return ExtensionInstallStatus.ENABLED
}

interface InstallDetails {
  id: string
  manifest: string
  localizedName: string
  esbAllowlist: boolean
  iconUrl: string
}

async function beginInstall(
  { sender, senderFrame }: Electron.IpcMainInvokeEvent,
  state: WebStoreState,
  details: InstallDetails,
) {
  const extensionId = details.id

  // Orivon patch: a session that takes no install says so here, before the icon is fetched or the person asked.
  if (state.installRefusal !== undefined) return { result: Result.INSTALL_ERROR, message: state.installRefusal }

  // Orivon patch 19: marked before the person is asked, and unmarked only by the call that marked it.
  if (state.installing.has(extensionId)) {
    return { result: Result.INSTALL_IN_PROGRESS }
  }
  state.installing.add(extensionId)

  try {
    let manifest: chrome.runtime.Manifest
    try {
      manifest = JSON.parse(details.manifest)
    } catch {
      return { result: Result.MANIFEST_ERROR }
    }

    const installStatus = getExtensionInstallStatus(state, extensionId, manifest)
    switch (installStatus) {
      case ExtensionInstallStatus.INSTALLABLE:
        break // good to go
      case ExtensionInstallStatus.BLOCKED_BY_POLICY:
        return { result: Result.BLOCKED_BY_POLICY }
      default: {
        d('unable to install extension %s with status "%s"', extensionId, installStatus)
        return { result: Result.UNKNOWN_ERROR }
      }
    }

    let iconUrl: URL
    try {
      iconUrl = new URL(details.iconUrl)
    } catch {
      return { result: Result.INVALID_ICON_URL }
    }
    if (!isStoreIconUrl(iconUrl)) return { result: Result.INVALID_ICON_URL }

    let icon: NativeImage
    try {
      const response = await fetch(iconUrl.href, { redirect: 'error' })
      const imageBuffer = Buffer.from(await response.arrayBuffer())
      icon = nativeImage.createFromBuffer(imageBuffer)
    } catch {
      return { result: Result.ICON_ERROR }
    }

    const browserWindow = BrowserWindow.fromWebContents(sender)
    if (!senderFrame || senderFrame.isDestroyed()) {
      return { result: Result.UNKNOWN_ERROR }
    }

    if (state.beforeInstall) {
      const result: unknown = await state.beforeInstall({
        id: extensionId,
        localizedName: details.localizedName,
        manifest,
        icon,
        frame: senderFrame,
        // Orivon patch: an omitted key, not one holding `undefined` --
        // ExtensionInstallDetails.browserWindow is `T?`, and the root
        // tsconfig's exactOptionalPropertyTypes tells those two apart.
        ...(browserWindow ? { browserWindow } : {}),
      })

      if (typeof result !== 'object' || typeof (result as any).action !== 'string') {
        return { result: Result.UNKNOWN_ERROR }
      } else if ((result as any).action !== 'allow') {
        return { result: Result.USER_CANCELLED }
      }
    }

    // Orivon patch 7: the manifest the person approved goes with the install,
    // so the host can refuse a download that asks for more.
    await installExtension(extensionId, { ...state, approvedManifest: details.manifest })
    return { result: Result.SUCCESS }
  } catch (error) {
    console.error('Extension installation failed:', error)
    return {
      result: Result.INSTALL_ERROR,
      message: error instanceof Error ? error.message : String(error),
    }
  } finally {
    state.installing.delete(extensionId)
  }
}

type IPCChannelHandler = (event: Electron.IpcMainInvokeEvent, ...args: any[]) => any
const handledIpcChannels = new Map<string, Map<Session, IPCChannelHandler>>()

export function registerWebStoreApi(webStoreState: WebStoreState) {
  /** Handle IPCs from the Chrome Web Store. */
  const handle = (
    channel: string,
    handle: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => any,
  ) => {
    let handlersMap = handledIpcChannels.get(channel)

    // Handle each channel only once
    if (!handlersMap) {
      handlersMap = new Map<Session, IPCChannelHandler>()
      handledIpcChannels.set(channel, handlersMap)

      ipcMain.handle(channel, async function handleWebStoreIpc(event, ...args) {
        d('received %s', channel)

        if (!isWebStoreFrame(event.senderFrame)) {
          d('ignoring webstore request from %s', event.senderFrame?.origin)
          return
        }

        const session = event.sender.session

        const handler = handlersMap?.get(session)
        if (!handler) {
          d('no handler for session %s', session.storagePath)
          return
        }

        const result = await handler(event, ...args)
        d('%s result', channel, result)
        return result
      })
    }

    // Add handler
    handlersMap.set(webStoreState.session, handle)
  }

  handle('chromeWebstore.beginInstall', async (event, details: InstallDetails) => {
    const { senderFrame } = event

    d('beginInstall', details)

    const result = await beginInstall(event, webStoreState, details)

    if (result.result === Result.SUCCESS) {
      queueMicrotask(() => {
        const sessionExtensions = webStoreState.session.extensions || webStoreState.session
        const ext = sessionExtensions.getExtension(details.id)
        if (ext && senderFrame && !senderFrame.isDestroyed()) {
          try {
            senderFrame.send('chrome.management.onInstalled', getExtensionInfo(ext))
          } catch (error) {
            console.error(error)
          }
        }
      })
    }

    return result
  })

  handle('chromeWebstore.completeInstall', async (event, id) => {
    // TODO: Implement completion of extension installation
    return Result.SUCCESS
  })

  handle('chromeWebstore.enableAppLauncher', async (event, enable) => {
    // TODO: Implement app launcher enable/disable
    return true
  })

  handle('chromeWebstore.getBrowserLogin', async () => {
    // TODO: Implement getting browser login
    return ''
  })
  handle('chromeWebstore.getExtensionStatus', async (_event, id, manifestJson) => {
    const manifest = JSON.parse(manifestJson)
    return getExtensionInstallStatus(webStoreState, id, manifest)
  })

  handle('chromeWebstore.getFullChromeVersion', async () => {
    return {
      version_number: process.versions.chrome,
      app_name: app.getName(),
    }
  })

  handle('chromeWebstore.getIsLauncherEnabled', async () => {
    // TODO: Implement checking if launcher is enabled
    return true
  })

  handle('chromeWebstore.getMV2DeprecationStatus', async () => {
    return webStoreState.minimumManifestVersion > 2
      ? MV2DeprecationStatus.SOFT_DISABLE
      : MV2DeprecationStatus.INACTIVE
  })

  handle('chromeWebstore.getReferrerChain', async () => {
    // TODO: Implement getting referrer chain
    return 'EgIIAA=='
  })

  handle('chromeWebstore.getStoreLogin', async () => {
    // TODO: Implement getting store login
    return ''
  })

  handle('chromeWebstore.getWebGLStatus', async () => {
    await app.getGPUInfo('basic')
    const features = app.getGPUFeatureStatus()
    return features.webgl.startsWith('enabled')
      ? WebGlStatus.WEBGL_ALLOWED
      : WebGlStatus.WEBGL_BLOCKED
  })

  handle('chromeWebstore.install', async (event, id, silentInstall) => {
    // TODO: Implement extension installation
    return Result.SUCCESS
  })

  handle('chromeWebstore.isInIncognitoMode', async () => {
    // TODO: Implement incognito mode check
    return false
  })

  handle('chromeWebstore.isPendingCustodianApproval', async (event, id) => {
    // TODO: Implement custodian approval check
    return false
  })

  handle('chromeWebstore.setStoreLogin', async (event, login) => {
    // TODO: Implement setting store login
    return true
  })

  handle('chrome.runtime.getManifest', async () => {
    // TODO: Implement getting extension manifest
    return {}
  })

  handle('chrome.management.getAll', async (event) => {
    const sessionExtensions = webStoreState.session.extensions || webStoreState.session
    const extensions = sessionExtensions.getAllExtensions()
    return extensions.map(getExtensionInfo)
  })

  handle('chrome.management.setEnabled', async (event, id, enabled) => {
    // TODO: Implement enabling/disabling extension
    return true
  })

  handle(
    'chrome.management.uninstall',
    async (event, id, options: { showConfirmDialog: boolean }) => {
      if (options?.showConfirmDialog) {
        // TODO: confirmation dialog
      }

      try {
        // Orivon patch 16: the page is told an extension is gone only when it is.
        if (!(await uninstallExtension(id, webStoreState))) return Result.UNKNOWN_ERROR
        // Orivon patch 10: the store tab can be gone by the time this runs, and a throw here
        // is uncaught, which exits the main process.
        queueMicrotask(() => {
          if (event.sender.isDestroyed()) return
          try {
            event.sender.send('chrome.management.onUninstalled', id)
          } catch (error) {
            console.error(error)
          }
        })
        return Result.SUCCESS
      } catch (error) {
        console.error(error)
        return Result.UNKNOWN_ERROR
      }
    },
  )
}
