// Which integrations keep keys in their own storage, which removing one, or replacing its version, clears. Read from the declaration, so it names no package.
import type { Integration } from '../../contracts/index.js'

/** An Account with a descriptor held `here`. */
export const keepsKeysHere = (declaration: Integration | undefined): boolean =>
  declaration?.type === 'account' && declaration.descriptors.some((descriptor) => descriptor.key.held === 'here')
