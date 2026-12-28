// The page of the EthFS this site carries: the browser starts it in a hidden host of its own, for this site alone, when the site
// asks for ETHFS_0_1 and the browser has nothing that answers it. All the work is in service.js.

import { createService } from './service.js'

window.orivonIntegration.provide('ETHFS_0_1', createService())
