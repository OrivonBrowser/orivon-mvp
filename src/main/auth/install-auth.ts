// Wires the two questions a server can ask of a tab before it answers: a username and password (`login`, which a proxy
// asks too, of Orivon's own requests as well as a tab's) and a client certificate (`select-client-certificate`). Each is
// answered by a sheet over a tab; for a server or a certificate, anything that is not a tab keeps Electron's own answer, no.
import type { BaseWindow, WebContents } from 'electron'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { askChooser } from './ask-chooser.js'
import { forgetCertErrors, watchCertErrors } from './cert-error-watch.js'
import { challenges } from './auth-state.js'
import { handleSelectClientCertificate } from './client-certificate.js'
import { handleLogin } from './login-handler.js'
import { hostsOfTabs } from './certificate-open.js'
import { certificates } from './note-certificate.js'
import { loadOf } from './tab-load.js'
import { requestSlot } from '../overlays/tab-slots.js'
import { isIntegrationHost } from '../integration-host/host-view.js'
import { answerProxy, AskedRequests } from './proxy-login.js'
import { openedByPerson, startedByBrowser, watchOpenings } from './person-opened.js'
import { connectProxySignIns, noteTabShown, proxySignIns, transportOf } from './proxy-sign-in-state.js'
import { setProxySignInSource } from '../route/lookup-session.js'
import { upgradeTracker } from '../privacy/https-fallback.js'
import { VERDICT_MEMORY } from '../verifier/remembered-verdict.js'
import { setPendingAddress } from '../shell/signals/pending-address.js'
import { onDocumentReplaced } from '../../broker/transport/page-leaving.js'

const formatDate = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

export const installAuth: ShellInstaller = {
  name: 'auth',
  install: (app, services) => {
    const findTab = (contents: Parameters<typeof services.windows.findTab>[0]): ReturnType<typeof services.windows.findTab> => services.windows.findTab(contents)
    connectProxySignIns(findTab)
    const login = { challenges, findTab, loadOf, ask: requestSlot, pending: setPendingAddress, startedByBrowser, ofIntegration: isIntegrationHost, proxies: { signIns: proxySignIns, transport: transportOf, requests: new AskedRequests(), openedByPerson } }
    watchOpenings(app)
    setProxySignInSource(({ host, port, scheme = '', realm = '' }, callback, request) => { void answerProxy(login.proxies, { info: { host, port, scheme, realm }, request }, callback) }) // orivon:floating-ok -- it catches its own failures
    const certificate = { findTab, ask: askChooser, formatDate, now: Date.now }
    app.on('login', (event, contents, details, info, callback) => { handleLogin(login, event, contents, details, info, callback) })
    app.on('select-client-certificate', (event, contents, url, list, callback) => { handleSelectClientCertificate(certificate, event, contents, url, list, callback) })
    certificates.keepHosts(() => hostsOfTabs(services.windows.all()))
    const certErrors = { findTab, ask: requestSlot, claimed: (id: number, url: string, code: number) => upgradeTracker.claims(id, url, code), kept: (host: string, since: number) => VERDICT_MEMORY.mayBeKept(host, since) }
    const focusWatched = new WeakSet<BaseWindow>()
    // A view set aside comes back to its tab, and is announced again.
    const ending = new WeakSet<WebContents>()
    const endOnCommit = (contents: WebContents): void => {
      if (ending.has(contents)) return
      ending.add(contents)
      onDocumentReplaced(contents, () => {
        const found = findTab(contents)
        if (found !== null) challenges.leave(found.window, found.tabId)
      })
    }
    services.tabLifecycle.subscribe({
      tabCreated: (contents, window) => {
        watchCertErrors(contents, certErrors)
        endOnCommit(contents)
        if (window === undefined || focusWatched.has(window)) return
        focusWatched.add(window)
        window.on('focus', () => {
          const shown = services.windows.all().find((candidate) => candidate.window === window)?.tabs.activeWebContents()
          if (shown !== undefined) noteTabShown(shown)
        })
      },
      tabActivated: noteTabShown,
      viewReplaced: (old, contents) => { forgetCertErrors(old); watchCertErrors(contents, certErrors); endOnCommit(contents) },
      tabClosing: ({ id, window }) => {
        const owner = services.windows.all().find((candidate) => candidate.window === window)
        if (owner !== undefined) challenges.dropTab(owner, id)
      }
    })
  }
}
