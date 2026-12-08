import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { shimEsbuild, shimTypeScript } from '../scripts/build/shim-package.js'

// The e2e suites launch a real Electron binary, so vitest.config.ts's
// `include` keeps them out of the unit suite. `vitest run <path>` does not
// bypass `include`, so selecting them takes this second config. `test/apps/**`
// is excluded: those are the apps the suites serve, not suites. A package's
// own suites live in its `e2e/` folder (test/README.md section Layout).
//
// Run with: npx vitest run --config test/vitest.e2e.config.ts
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [shimTypeScript()],
  esbuild: shimEsbuild,
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/packages/*/e2e/**/*.test.ts'],
    exclude: ['node_modules', 'out', 'dist', 'test/apps/**'],
    // The default reporter swallows a passing test's console.log, and a run
    // must report what it observed without anyone passing a flag.
    reporters: ['verbose'],
    // Serial: every suite binds the same fixed fixture ports
    // (test/apps/fixture/config.mjs) and launches Electron, so two at once
    // fail to bind STATIC_PORT and fail electron.launch() with ETXTBSY.
    // Separate port ranges would not fix it: concurrent launches still race.
    fileParallelism: false,
    // A hook that closes Electron (closeElectron) may take two races of APP_CLOSE_RACE_MS (test/support/launch-electron.mjs: the graceful steps, then app.close())
    // and the wait for the killed tree, which is more than vitest's 10 s default for a hook; a hook with its own limit still keeps it.
    hookTimeout: 60_000,
    // Failure evidence for every spec; see test/support/qa-evidence.mjs.
    globalSetup: ['test/support/qa-global-setup.ts'],
    setupFiles: ['test/support/qa-setup.ts'],
    // The specs import the shim package's test support, TypeScript that Node loads from no file under node_modules.
    server: { deps: { inline: ['@orivon/shim'] } }
  }
})
