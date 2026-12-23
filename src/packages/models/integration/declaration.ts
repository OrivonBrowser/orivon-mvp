// How the AI models package declares its connections: one `network-node` integration in the manifest of its packet's site, with a hidden page that answers `LLM_0_1` and a page of the package's
// own drawn in its session. Imported by the build (which writes the manifest), by the packet and by its tests.
import type { NetworkNodeIntegration, PackageInfo } from '../../../contracts/index.js'

export const MODELS_ADDRESS = 'models.orivon.eth'
export const MODELS_ORIGIN = `https://${MODELS_ADDRESS}`
export const MODELS_VERSION = '1.0.0'
export const MODELS_APP_ID = 'orivon.models'
export const MODELS_APP_NAME = 'AI models'
export const MODELS_SUMMARY = 'Connects AI models you have a key, a plan or a server for.'

export const MODELS_CODE = 'LLM_0_1'
export const MODELS_DECLARATION_ID = 'models'
export const MODELS_NAME = 'AI models'
export const MODELS_ENTRY = 'models.html'
export const MODELS_SCRIPT_PATH = '/models.js'
export const MODELS_GUI = 'gui.html'
export const MODELS_GUI_SCRIPT_PATH = '/gui.js'
export const MODELS_ICON = 'icon.svg'

/** Where a server on this computer listens unless the person says otherwise: the one address the declaration holds, since an address asked for at use is added to a list that is not empty. */
export const LOCAL_SERVER_PORT = 11434
/** The port the ChatGPT sign-in's page returns to, listened on only while a sign-in is open. */
export const SIGN_IN_PORT = 1455

export const MODELS_DECLARATION: NetworkNodeIntegration = {
  type: 'network-node',
  id: MODELS_DECLARATION_ID,
  name: MODELS_NAME,
  hosting: 'page',
  entry: MODELS_ENTRY,
  icon: MODELS_ICON,
  codes: [MODELS_CODE],
  capabilities: {
    // Any service at the https port (the person chooses it, so none can be named here); this computer's usual model server and, asked at the moment of use, any other on this computer or a home
    // network; the port of the sign-in's answer; and the keys, sealed with the integration's own secret.
    net: { https: { connect: ['*:443'] }, tcp: { connect: [`localhost:${String(LOCAL_SERVER_PORT)}`], askConnect: true, listen: { local: [String(SIGN_IN_PORT)] } } },
    secrets: {}
  }
}

export const MODELS_PACKAGE_INFO: PackageInfo = { summary: MODELS_SUMMARY, picture: MODELS_ICON, gui: MODELS_GUI, guiHost: MODELS_DECLARATION_ID }

/** The manifest of the packet: `assets` lists every file but the entry and the manifest, as a site's does. */
export function modelsManifest (paths: readonly string[]): string {
  return JSON.stringify({
    orivonApiVersion: 0,
    id: MODELS_APP_ID,
    name: MODELS_APP_NAME,
    version: MODELS_VERSION,
    entry: MODELS_ENTRY,
    assets: paths.filter((path) => path !== MODELS_ENTRY),
    capabilities: {},
    integrations: [MODELS_DECLARATION],
    package: MODELS_PACKAGE_INFO
  }, null, 2)
}
