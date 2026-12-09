// Where the package's own page's script is in the packet: the manifest names the page (`package.gui`, `SWARM_GUI`), the packet bundles the script from its source.
export { SWARM_GUI } from '../integration/declaration.js'

/** The page's script, as the path it is served at. */
export const SWARM_GUI_SCRIPT_PATH = '/gui.js'
