# Design notes: libraries

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A private session reads and writes none of it.** Without a store in the context the loader serves every declared
module from the site's own file and the install runner keeps nothing, so a private window leaves no trace in the
profile's libraries and learns nothing of them.
