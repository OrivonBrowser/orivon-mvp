# Where each pre-installed site's files come from

One section for each folder here. The files of a folder are the tree the site published, byte for byte; nothing is edited, added or left out.

## `example-names/`: OG names, `example-names.eth`, version 0.1.5

| | |
|---|---|
| Site | OG names (manifest id `eth.orivonstack.og`), the register and manage site of `.og` names; it declares the name resolver `example-names` for `.og` |
| Version | 0.1.5 |
| Source | the public `orivon-ports` repository, `apps/og`, at commit `a9474c061f53103537be32cec38bb658efde1228` (the manifest's `source.portsCommit`) |
| Published as | CID `bafybeiexyfhd5vmpzwk73nh4oig3noafn7vry3sznkwkxnk5ykoepuheai` (91 files: the 90 the bundle hash covers, the manifest and every file it lists, and `.well-known/orivon-ddoc.json`), under the IPNS key `k51qzi5uqu5dmk5rpjm1wz057ufmn2bxs52g4x32xvm9z3virs3lhigkg2zuon` |
| Bundle hash | `sha256:b566e1c1de8cdf18a4bfe9bb36d8dbe0218fa3d694a1ec51b9b0106a8c0fd0db`, the value `src/main/preinstalled/sites.ts` lists and the build checks |
| Licence | AGPL-3.0-only, the licence of the `orivon-ports` repository it comes from; its source is that commit. Inside the folder: the name normalizer `resolver/vendor/ens-normalize.js` is MIT (`ens-normalize.LICENSE` beside it), the fonts are SIL OFL 1.1 (`assets/fonts/OFL.txt`) and the pictures are Apache-2.0 (`assets/img/LICENSE-2.0.txt`). Each notice is a file of the folder, so a package that carries the folder carries them |

### Moving to a new version

1. Take the tree the site published for the new version (the CID its IPNS key names), with `.well-known/` included.
2. Replace the folder with it, whole.
3. In `src/main/preinstalled/sites.ts`, set the entry's `bundleHash` to the new bundle hash, and its `publisher` to what
   `src/main/integrations/publisher-reader.ts` reads for the name now.
4. Update this section: the version, the commit, the CID and the bundle hash.

The build fails until the folder and the entry agree.
