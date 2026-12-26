// Orivon's entry point for the preload of extension pages and service workers: `chrome.*`, then what has to run right
// after it in the SAME script. A second `session.registerPreloadScript({ type: 'service-worker' })` on one session never
// runs for a worker start, so the worker health check (extension-sw-preload-recovery.ts) rides in this file.
//
// For the page only: the permission query wrapper, and `window.orivon.use`, called as the extension
// (surface/extension-orivon.ts).
//
// extension-host.ts registers the bundled output (out/preload/extension-api.js) for both 'frame' and 'service-worker'.
import { EXTENSION_MAIN_WORLD_APIS } from './extension-apis/apis.js'
import { installExtensionApis } from './extension-platform/install.js'
import { installServiceWorkerPreloadHealthCheck } from './extension-sw-verify.js'
import { installPermissionQueryInExtensionPage } from './permission-query.js'
import { exposeExtensionOrivon } from './surface/extension-orivon.js'

installExtensionApis(EXTENSION_MAIN_WORLD_APIS)
installServiceWorkerPreloadHealthCheck()
installPermissionQueryInExtensionPage()
exposeExtensionOrivon()
