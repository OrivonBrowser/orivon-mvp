// The package page, `orivon://integrations/GUI/<name>`: the package the address names, its own page when it has one, and what the person can do when it is not here.
// What exists, and what an install did, is main's to say.
import { internalBridge } from '../shared/bridge.js'
import { PackageGuiState } from './state.js'
import { PackageGuiView } from './view.js'

const bridge = internalBridge()
const state = new PackageGuiState(bridge, location.pathname)
const view = new PackageGuiView(state, bridge)
const app = document.getElementById('app')
if (app !== null) view.mount(app)
void state.start()
