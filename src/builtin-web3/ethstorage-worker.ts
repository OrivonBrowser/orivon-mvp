// The worker the hidden page starts to hash a piece of an EthStorage file: the one script of the bundle that carries the KZG library and the
// trusted setup, so the page that opens no such file never loads them. It reaches nothing: it answers the messages the checker posts it.
import { answerOf } from '../protocols/web3/ethstorage/worker-answer.js'
import { commitBlob } from '../protocols/web3/ethstorage/kzg-commit.js'

const scope = self as unknown as { onmessage: ((event: { readonly data: unknown }) => void) | null, postMessage: (message: unknown) => void }

scope.onmessage = (event) => {
  const answer = answerOf(event.data, commitBlob)
  if (answer !== null) scope.postMessage(answer)
}
