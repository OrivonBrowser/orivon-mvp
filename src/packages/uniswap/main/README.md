# `src/packages/uniswap/main/`: the door

`index.ts` exports the listing of the packet, which is all core imports of this package. It must not import `electron`: the build reads it in plain Node.
