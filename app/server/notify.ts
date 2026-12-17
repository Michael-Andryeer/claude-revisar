import { execFile } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { taskIdentity, taskLabel } from '../shared/contracts.ts'
import type { ReviewFile, SessionInfo } from '../shared/contracts.ts'
import { REVIEW_NAME_RE, SESSION_ID_RE, parseReview, parseSession } from './store.ts'

export type Spawner = (command: string, args: readonly string[]) => Promise<string>

export type NotifierOptions = {
  home: string
  spawner?: Spawner
  open: (sessionId: string, taskId: number) => Promise<unknown>
  now?: () => number
  everyMs?: number
}

export const NOTIFY_EVERY_MS = 1000
export const STARTUP_GRACE_MS = 2 * 60 * 1000
const NOTIFY_TIMEOUT_MS = 2 * 60 * 1000

type Found = { key: string; sessionId: string; taskId: number }

type Ready = { found: Found; review: ReviewFile; session: SessionInfo }

export const systemSpawner: Spawner = (command, args) =>
  new Promise(done => {
    execFile(command, [...args], { timeout: NOTIFY_TIMEOUT_MS, encoding: 'utf8' }, (error, stdout) => {
      if (error !== null && error.code === 'ENOENT') {
        console.error(`revisar: ${command} não encontrado`)
      }
      done(error === null ? stdout : '')
    })
  })

const readJson = async (file: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

export const notificationArgs = (label: string, count: number, tasks = 1) => [
  '--app-name=Revisar',
  '--action=default=Abrir',
  '--wait',
  '--expire-time=15000',
  tasks === 1 ? 'Revisão pronta' : 'Revisões prontas',
  `${label} (${count} ${count === 1 ? 'arquivo' : 'arquivos'})\nClique para abrir ou use /revisar`,
]

const taskText = ({ found, review, session }: Ready) => {
  const identity = taskIdentity(session, review.group)

  return identity.title === undefined ? taskLabel({ ...identity, taskId: found.taskId }) : `${identity.project} · ${identity.title}`
}

const batchLabel = (batch: readonly Ready[]) => {
  const [only] = batch
  if (batch.length === 1 && only !== undefined) {
    return taskText(only)
  }
  const projects = new Set(batch.map(item => taskIdentity(item.session, item.review.group).project))

  return `${[...projects].join(', ')} · ${batch.length} tarefas`
}

const byClose = (ready: readonly Ready[]) => {
  const batches = new Map<string, Ready[]>()
  for (const item of ready) {
    const key = [item.found.sessionId, item.review.closedAt, item.review.artifactUrl].join('\0')
    batches.set(key, [...(batches.get(key) ?? []), item])
  }

  return [...batches.values()]
}

export const createNotifier = ({
  home,
  spawner = systemSpawner,
  open,
  now = Date.now,
  everyMs = NOTIFY_EVERY_MS,
}: NotifierOptions) => {
  const sessionsDir = join(home, 'sessions')
  const seen = new Set<string>()
  const control: { timer: ReturnType<typeof setInterval> | null; isScanning: boolean } = { timer: null, isScanning: false }

  const listSessions = async (): Promise<string[] | null> => {
    try {
      const entries = await readdir(sessionsDir, { withFileTypes: true })

      return entries.filter(entry => entry.isDirectory() && SESSION_ID_RE.test(entry.name)).map(entry => entry.name)
    } catch {
      return null
    }
  }

  const listFound = async (sessionIds: readonly string[]): Promise<Found[]> => {
    const perSession = await Promise.all(
      sessionIds.map(async sessionId => {
        const names = await readdir(join(sessionsDir, sessionId, 'reviews')).catch(() => [])

        return names
          .map(name => REVIEW_NAME_RE.exec(name)?.[1])
          .filter((id): id is string => id !== undefined)
          .map(id => ({ key: `${sessionId}/${id}`, sessionId, taskId: Number(id) }))
      }),
    )

    return perSession.flat().sort((a, b) => a.sessionId.localeCompare(b.sessionId) || a.taskId - b.taskId)
  }

  const readFound = async (found: Found) => {
    const [review, session] = await Promise.all([
      readJson(join(sessionsDir, found.sessionId, 'reviews', `${found.taskId}.json`)),
      readJson(join(sessionsDir, found.sessionId, 'session.json')),
    ])

    return {
      review: parseReview(review, found.sessionId, found.taskId),
      session: parseSession(session, found.sessionId),
    }
  }

  const notify = (batch: readonly Ready[]) => {
    const [first] = batch
    if (first === undefined) {
      return
    }
    const files = batch.reduce((sum, item) => sum + item.review.files.length, 0)
    void spawner('notify-send', notificationArgs(batchLabel(batch), files, batch.length))
      .then(stdout => (stdout.trim() === 'default' ? open(first.found.sessionId, first.found.taskId) : undefined))
      .catch(error => console.error(`revisar: notificação falhou: ${String(error)}`))
  }

  const prime = async () => {
    const startedAt = now()
    const sessionIds = (await listSessions()) ?? []
    for (const found of await listFound(sessionIds)) {
      const { review } = await readFound(found)
      if (review !== null && startedAt - review.closedAt > STARTUP_GRACE_MS) {
        seen.add(found.key)
      }
    }
  }

  const scan = async () => {
    if (control.isScanning) {
      return
    }
    control.isScanning = true
    try {
      const sessionIds = await listSessions()
      if (sessionIds === null) {
        return
      }
      const alive = new Set(sessionIds)
      for (const key of seen) {
        if (!alive.has(key.slice(0, key.indexOf('/')))) {
          seen.delete(key)
        }
      }
      const ready: Ready[] = []
      for (const found of await listFound(sessionIds)) {
        if (seen.has(found.key)) {
          continue
        }
        const { review, session } = await readFound(found)
        if (review === null || session === null) {
          continue
        }
        seen.add(found.key)
        ready.push({ found, review, session })
      }
      byClose(ready).forEach(notify)
    } finally {
      control.isScanning = false
    }
  }

  const tick = () => {
    scan().catch(error => console.error(`revisar: varredura falhou: ${String(error)}`))
  }

  const start = async () => {
    await prime()
    await scan()
    control.timer = setInterval(tick, everyMs)
    control.timer.unref()
  }

  const stop = () => {
    if (control.timer !== null) {
      clearInterval(control.timer)
      control.timer = null
    }
  }

  return { start, stop, scan, prime, seen }
}
