// The built-in agent's conversations, kept in the IndexedDB of the session its host runs in: the session is the agent's own, so
// removing the agent's data takes them with it, and no backup or sync reads that session.
import { conversationBytes, countTasks, isOpen, pruneToCaps, summaryOf } from './bounds.js'
import type { ConversationSummary, StoredConversation, TaskCounts } from './bounds.js'
import { lastTaskOf } from './last-task.js'
import type { LastTask } from './last-task.js'

export const DATABASE = 'orivon-agent'
const STORE = 'conversations'

export interface Usage {
  readonly conversations: number
  readonly bytes: number
  readonly tasks: TaskCounts
}

export interface ConversationStore {
  /** Newest first. */
  list: () => Promise<ConversationSummary[]>
  get: (id: string) => Promise<StoredConversation | undefined>
  /** Writes `conversation`, then deletes the oldest others until the caps hold; says how many it deleted. */
  save: (conversation: StoredConversation) => Promise<{ readonly dropped: number }>
  remove: (id: string) => Promise<void>
  usage: () => Promise<Usage>
  /** The task that started last, as a person may include it in a bug report; null when none has run. */
  latestTask: () => Promise<LastTask | null>
  /** Marks every task still open as stopped by the agent being closed, and says how many; a task is never resumed. */
  settleTasks: () => Promise<number>
}

function settled<T> (request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error ?? new Error('the request failed')) }
  })
}

function finished (transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => { resolve() }
    transaction.onerror = () => { reject(transaction.error ?? new Error('the transaction failed')) }
    transaction.onabort = () => { reject(transaction.error ?? new Error('the transaction was cut off')) }
  })
}

async function open (factory: IDBFactory): Promise<IDBDatabase> {
  const request = factory.open(DATABASE, 1)
  request.onupgradeneeded = () => { request.result.createObjectStore(STORE, { keyPath: 'id' }) }
  return await settled(request)
}

export async function openConversationStore (factory: IDBFactory = indexedDB): Promise<ConversationStore> {
  const database = await open(factory)
  const all = async (): Promise<StoredConversation[]> => (await settled(database.transaction(STORE).objectStore(STORE).getAll())) as StoredConversation[]
  return {
    list: async () => (await all()).map(summaryOf).sort((a, b) => b.updatedAt - a.updatedAt),
    get: async (id) => (await settled(database.transaction(STORE).objectStore(STORE).get(id))) as StoredConversation | undefined,
    save: async (conversation) => {
      // One transaction: the write and the deletes that keep the caps are all done or none is.
      const transaction = database.transaction(STORE, 'readwrite')
      const store = transaction.objectStore(STORE)
      store.put(conversation)
      const held = (await settled(store.getAll())) as StoredConversation[]
      const { drop } = pruneToCaps(held, conversation.id)
      for (const id of drop) store.delete(id)
      await finished(transaction)
      return { dropped: drop.length }
    },
    remove: async (id) => {
      const transaction = database.transaction(STORE, 'readwrite')
      transaction.objectStore(STORE).delete(id)
      await finished(transaction)
    },
    usage: async () => {
      const held = await all()
      return { conversations: held.length, bytes: held.reduce((sum, conversation) => sum + conversationBytes(conversation), 0), tasks: countTasks(held) }
    },
    latestTask: async () => lastTaskOf(await all()),
    settleTasks: async () => {
      const transaction = database.transaction(STORE, 'readwrite')
      const store = transaction.objectStore(STORE)
      const held = (await settled(store.getAll())) as StoredConversation[]
      let settledCount = 0
      for (const conversation of held) {
        const open = (conversation.tasks ?? []).filter((task) => isOpen(task.state)).length
        if (open === 0) continue
        settledCount += open
        store.put({ ...conversation, tasks: (conversation.tasks ?? []).map((task) => isOpen(task.state) ? { ...task, state: 'stopped' as const, interrupted: true as const } : task) })
      }
      await finished(transaction)
      return settledCount
    }
  }
}
