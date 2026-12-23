// Stands for the shim package's own test support, which is TypeScript under node_modules: Node loads none.
import { orivonShimPlugin } from '@orivon/shim'

export const shimEsbuildPlugin = () => orivonShimPlugin()
