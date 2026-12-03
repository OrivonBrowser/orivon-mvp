# Design notes: policy

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**`bind(0)` returns ranges, not a yes.** Port 0 asks the OS to pick, and a bare yes would let it
pick outside what the person read ("ports 6881-6889"). Returning the granted ranges means the
caller binds inside them by the shape of the result, as `ConnectAllowed.addresses` does for
connect. Provisional: A88.
