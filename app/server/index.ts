import { randomBytes, randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, readFile, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import type { ServerInfo } from '../shared/contracts.ts'
import { createApi } from './api.ts'
import type { Navigate } from '../shared/contracts.ts'
import { createNotifier } from './notify.ts'
import type { Spawner } from './notify.ts'
import { schedulePrune } from './prune.ts'
import { createStore, writeFileAtomic } from './store.ts'
import { openWindow, systemRunner } from './window.ts'
import type { Runner } from './window.ts'

export const DEFAULT_PORT = 47321
const EXTRA_PORT_ATTEMPTS = 20

export type StartOptions = {
  home: string
  port: number
  now?: () => number
  runner?: Runner
  spawner?: Spawner
  distDir?: string
  cacheMs?: number
  notifyEveryMs?: number
}

export const defaultHome = () => process.env.REVISAR_HOME ?? join(homedir(), '.cache', 'claude-revisar')

const defaultDistDir = () => fileURLToPath(new URL('../web/dist', import.meta.url))

const errorCode = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''

const listenOnce = (server: Server, port: number) =>
  new Promise<number>((done, fail) => {
    const onError = (error: Error) => {
      server.off('listening', onListening)
      fail(error)
    }
    const onListening = () => {
      server.off('error', onError)
      done((server.address() as AddressInfo).port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })

const listen = async (server: Server, port: number) => {
  const attempts = port === 0 ? 1 : EXTRA_PORT_ATTEMPTS + 1
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await listenOnce(server, port + attempt)
    } catch (error) {
      if (errorCode(error) !== 'EADDRINUSE' || attempt === attempts - 1) {
        throw error
      }
    }
  }
  throw new Error('no port available')
}

export const startServer = async (options: StartOptions) => {
  const { home } = options
  const now = options.now ?? Date.now
  const runner = options.runner ?? systemRunner
  const token = randomBytes(32).toString('hex')
  const infoFile = join(home, 'server.json')
  await mkdir(join(home, 'sessions'), { recursive: true, mode: 0o700 })

  const store = createStore({ home, now, cacheMs: options.cacheMs })
  const navigation: { current?: Navigate } = {}
  const address = { port: 0 }

  const requestOpen = async (sessionId?: string, taskId?: number) => {
    if (sessionId !== undefined && taskId !== undefined) {
      navigation.current = { sessionId, taskId, nonce: randomUUID() }
    }

    return openWindow({ port: address.port, token, sessionId, taskId }, runner)
  }

  const api = createApi({
    store,
    token,
    port: () => address.port,
    distDir: options.distDir ?? defaultDistDir(),
    navigation,
    requestOpen,
  })
  const server = createServer(api.listener)
  server.requestTimeout = 15_000
  server.headersTimeout = 10_000
  server.keepAliveTimeout = 5_000

  address.port = await listen(server, options.port)
  const info: ServerInfo = { port: address.port, token, pid: process.pid, startedAt: now() }
  await writeFileAtomic(infoFile, `${JSON.stringify(info, null, 2)}\n`, 0o600)

  const notifier = createNotifier({
    home,
    spawner: options.spawner,
    now,
    everyMs: options.notifyEveryMs,
    open: (sessionId, taskId) => requestOpen(sessionId, taskId),
  })
  await notifier.start()
  const stopPrune = schedulePrune(store)

  const close = async () => {
    notifier.stop()
    stopPrune()
    await new Promise<void>(done => {
      server.close(() => done())
      server.closeAllConnections()
    })
    const current = await readFile(infoFile, 'utf8').catch(() => '')
    if (current.includes(token)) {
      await unlink(infoFile).catch(() => undefined)
    }
  }

  return { port: address.port, token, store, close }
}

const parsePort = (value: string | undefined) => {
  const port = Number(value ?? DEFAULT_PORT)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`REVISAR_PORT inválida: ${value}`)
  }

  return port
}

const isEntryPoint = () => {
  const entry = process.argv[1]
  if (entry === undefined) {
    return false
  }
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}

const main = async () => {
  const app = await startServer({ home: defaultHome(), port: parsePort(process.env.REVISAR_PORT) })
  console.log(`revisar: ouvindo em http://127.0.0.1:${app.port}`)
  const stop = () => {
    app
      .close()
      .catch(error => console.error(`revisar: erro ao encerrar: ${String(error)}`))
      .finally(() => process.exit(0))
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

if (isEntryPoint()) {
  main().catch(error => {
    console.error(`revisar: falha ao iniciar: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
