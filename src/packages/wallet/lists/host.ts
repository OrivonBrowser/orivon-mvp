// The hidden page of an Address list: one script for every list, which finds its list from the path it is served at and answers `ADDRESS_LIST_0_1` for it. The browser runs the page sealed
// (no network) and calls it only for the person's wallet.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { listAt } from '../integration/lists.js'
import { answersOf } from './answers.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

const list = listAt(window.location.pathname)
if (list === undefined) throw new Error('this page is no Address list of the package')
surface.provide('ADDRESS_LIST_0_1', answersOf(list))
