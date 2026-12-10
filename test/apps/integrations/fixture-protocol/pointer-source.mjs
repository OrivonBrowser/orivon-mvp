// A source a protocol page asks which update a name points at now, and for the files of an update: the answer can move between two phases of a spec, and every answer can be
// held back until the spec lets it go, as a server that does not answer is. It is the server `pointer` of `site.mjs` names: `GET /pointer/<name>` answers the newest update the source holds for the name
// (`{ index, root }`, `root` being the content name of its files) and 404 for a name it holds none of, and `GET /content/<root>` answers `{ files }`. It imports nothing of the build.
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

/** The name an update's files go by: the hash of their entries in path order, which the page recomputes over what it read before it keeps or serves them. */
export function contentNameOf (files) {
  return createHash('sha256').update(JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))).digest('hex')
}

/**
 * Starts the source on a port of its own and returns what a spec drives it with.
 * @returns {Promise<{ url: string, requests: string[], answered: () => number, setUpdates: (name: string, updates: Array<Record<string, string>>) => void, hold: () => void, release: () => void, forget: () => void, close: () => Promise<void> }>}
 */
export async function startPointerSource () {
  /** name -> the updates it points through, oldest first: the index of an update is its place in the list. */
  const held = new Map()
  const requests = []
  const waiting = []
  let answeredCount = 0
  let holding = false
  const answer = (res, status, body) => {
    const send = () => {
      answeredCount++
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    }
    if (holding) waiting.push(send)
    else send()
  }
  const server = createServer((req, res) => {
    const path = req.url ?? ''
    requests.push(path)
    if (path.startsWith('/pointer/')) {
      const updates = held.get(decodeURIComponent(path.slice('/pointer/'.length)))
      if (updates === undefined || updates.length === 0) return answer(res, 404, { error: 'no such name' })
      const index = updates.length - 1
      return answer(res, 200, { index, root: contentNameOf(updates[index]) })
    }
    if (path.startsWith('/content/')) {
      const root = path.slice('/content/'.length)
      const files = [...held.values()].flat().find((candidate) => contentNameOf(candidate) === root)
      return files === undefined ? answer(res, 404, { error: 'no such content' }) : answer(res, 200, { files })
    }
    return answer(res, 404, { error: 'no such route' })
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${String(port)}`,
    /** The paths asked, in order, since the source started or `forget` last ran. */
    requests,
    /** How many answers have gone out since the source started or `forget` last ran. */
    answered: () => answeredCount,
    /** The updates `name` points through from now on, oldest first (each the files of one update); an empty list makes the name unknown. */
    setUpdates: (name, updates) => { held.set(name, updates) },
    /** From now on every answer waits until `release`. */
    hold: () => { holding = true },
    release: () => { holding = false; for (const send of waiting.splice(0)) send() },
    forget: () => { requests.length = 0; answeredCount = 0 },
    close: async () => {
      holding = false
      waiting.length = 0
      server.closeAllConnections()
      await new Promise((resolve) => { server.close(resolve) })
    }
  }
}
