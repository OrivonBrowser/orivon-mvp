# Where each pre-installed site's files come from

One section for each folder here. The files of a folder are the tree the site published, byte for byte; nothing is edited, added or left out.

This build lists none.

## Moving a site to a new version

1. Take the tree the site published for the new version (the CID its IPNS key names), with `.well-known/` included.
2. Replace the folder with it, whole.
3. In `src/main/preinstalled/sites.ts`, set the entry's `bundleHash` to the new bundle hash, and its `publisher` to what
   `src/main/integrations/publisher-reader.ts` reads for the name now.
4. Update the site's section: the version, the commit, the CID and the bundle hash.

The build fails until the folder and the entry agree.
