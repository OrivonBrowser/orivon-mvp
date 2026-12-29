// `bare-sidecar` for a probe run with no `--program`: the kinds that need a worker are not run then.
export default class Sidecar {
  constructor () { throw new Error('this run has no Bare worker: give --program') }
}
