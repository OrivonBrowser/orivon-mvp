// Schedules the two halves of the update: the look that tells the person in the window in use, and the automatic update
// that fetches a release by itself once the browser is up. Each runs at start, every hour and when a setting is switched
// on, and whatever question waits for a window is retried every few seconds. Not in a private session, nor in a
// Microsoft Store install, which the Store updates itself.
import type { ShellInstaller } from '../shell/shell-installers.js'
import { RETRY_MS } from '../os/install-default-browser-ask.js'
import { isStoreInstall } from '../os/windows-store.js'
import { scheduleUpdateChecks, updateChecksEnabled, updateChecksForcedOff } from './update-schedule.js'
import { exposeUpdateCheckNow } from './update-test-seam.js'

export const installUpdateNotice: ShellInstaller = {
  name: 'update-notice',
  install: (app, services, _ctx, runtime) => {
    if (runtime.isPrivate || isStoreInstall()) return
    const notice = services.browserUpdate
    const { auto } = notice
    const lookAllowed = (): boolean => services.settings.get('updates.check')
    exposeUpdateCheckNow(async () => {
      await notice.runScheduled()
      await auto.run()
    })
    const askAgainLater = (): void => {
      notice.tryAsk().catch((error: unknown) => { console.error('[self-update] the question failed:', error) })
    }

    let retry: ReturnType<typeof setInterval> | undefined
    const followWaiting = (): void => {
      // A kiosk is told through Settings only, so it has nothing to retry.
      const waiting = notice.offer()?.pending === true && !services.kiosk
      if (waiting && retry === undefined) {
        retry = setInterval(() => { if (lookAllowed()) askAgainLater() }, RETRY_MS)
        retry.unref()
      } else if (!waiting && retry !== undefined) {
        clearInterval(retry)
        retry = undefined
      }
    }
    const stopListening = notice.onChange(followWaiting)

    // The question about GitHub waits for a window in use as the notice does; the notice asks again once the automatic update lets a version go.
    let askAuto: ReturnType<typeof setInterval> | undefined
    const stopAuto = auto.onChange(() => {
      const asking = auto.view().state === 'asking' && !services.kiosk
      if (asking && askAuto === undefined) {
        askAuto = setInterval(() => { auto.tryAsk().catch((error: unknown) => { console.error('[self-update] the question about GitHub failed:', error) }) }, RETRY_MS)
        askAuto.unref()
      } else if (!asking && askAuto !== undefined) {
        clearInterval(askAuto)
        askAuto = undefined
      }
      if (lookAllowed()) askAgainLater()
    })
    const stopSwitch = services.settings.onChange(({ key }) => {
      if (key !== 'updates.check' && key !== 'updates.install') return
      if (!services.settings.get('updates.check') || !services.settings.get('updates.install')) auto.switchedOff().catch((error: unknown) => { console.error('[self-update] switching the automatic update off failed:', error) })
    })

    const stopSchedule = scheduleUpdateChecks({
      enabled: () => updateChecksEnabled(lookAllowed(), isStoreInstall(), updateChecksForcedOff()),
      onEnabledChange: (listener) => services.settings.onChange((change) => { if (change.key === 'updates.check') listener() }),
      run: async () => { await notice.runScheduled() }
    })
    app.once('will-quit', () => {
      stopSchedule()
      stopListening()
      stopAuto()
      stopSwitch()
      auto.stop()
      if (retry !== undefined) clearInterval(retry)
      if (askAuto !== undefined) clearInterval(askAuto)
    })
  },
  // After the browser is up: a download is not to be in the way of the first window.
  afterStart: (app, services, _ctx, runtime) => {
    if (runtime.isPrivate || isStoreInstall()) return
    const { auto } = services.browserUpdate
    const stop = scheduleUpdateChecks({
      enabled: () => services.settings.get('updates.install') && updateChecksEnabled(services.settings.get('updates.check'), isStoreInstall(), updateChecksForcedOff()),
      onEnabledChange: (listener) => services.settings.onChange(({ key }) => { if (key === 'updates.check' || key === 'updates.install' || key === 'updates.github') listener() }),
      run: auto.run
    })
    // Allowing GitHub while the update is already on is a reason to look at once.
    const stopGithub = services.settings.onChange(({ key }) => { if (key === 'updates.github' && services.settings.get('updates.github')) auto.run().catch((error: unknown) => { console.error('[self-update] the automatic update failed:', error) }) })
    app.once('will-quit', () => {
      stop()
      stopGithub()
    })
  }
}
