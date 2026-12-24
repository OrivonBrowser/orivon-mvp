// The preload of the app e2e-app-electron-real-window.test.ts serves: what its windows' pages say to main and hear.

import { contextBridge, ipcRenderer } from 'electron'

const heard: string[] = []
ipcRenderer.on('push', (_event, text: string) => { heard.push(text) })

contextBridge.exposeInMainWorld('api', {
  ping: async (text: string): Promise<string> => await ipcRenderer.invoke('ping', text),
  heard: (): string[] => [...heard]
})
