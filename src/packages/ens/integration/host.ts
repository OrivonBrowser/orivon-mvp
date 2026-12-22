// The ENS resolver's script, which the browser runs as a Worker from the files the package carries: it answers the names codes for `.eth`, reading Ethereum through the nodes the person
// ordered, like any name resolver a site offers.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createEnsNames } from './answers.js'
import { NAMES_CODES } from './declaration.js'

const surface = (self as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this script is run by the browser as an integration')
const names = createEnsNames({ refusal: (reason) => surface.refusal(reason), unavailable: (words) => surface.unavailable(words), log: (line) => { console.error(line) } })
for (const code of NAMES_CODES) {
  if (code === 'NAMES_PAY_0_1') surface.provide(code, { payTo: names.payTo })
  else if (code === 'NAMES_OWNER_0_1') surface.provide(code, { owner: names.owner })
  else if (code === 'NAMES_0_2') surface.provide(code, { resolve: names.resolve, setRecord: names.setRecord })
  else surface.provide(code, { resolve: names.resolve })
}
