// The shared copies of libraries, started for a normal window and published as `ctx.libraries` for the loader to serve a
// pinned site's declared modules from. A private session starts none and publishes none: it neither reads nor writes the
// store, so every site in it loads its own copy and a private window leaves nothing behind. Listed above the loader, which
// reads the published store when it registers the first pinned site.
import { join } from 'node:path'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { publishLibraries } from '../registry.js'
import type { Subsystem } from '../registry.js'
import { createLibraryStore } from './library-store.js'
import { namesOfIntegrations } from './names-of-integrations.js'

export const LIBRARIES_DIR = 'libraries'

export const librariesSubsystem: Subsystem = {
  name: 'libraries',
  afterReady: (ctx) => {
    if (ctx.privateSession) return
    const userData = ctx.app.getPath('userData')
    publishLibraries(ctx, createLibraryStore({
      root: join(userData, LIBRARIES_DIR),
      now: () => Date.now(),
      log: (message) => { console.warn(message) },
      named: () => namesOfIntegrations(userData),
      note: (problem) => { noteProblem(problem) }
    }))
  }
}
