import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { OutboxMessage, ServerInfo } from '../types'
import { readText } from './round'
import type { Place } from './round'

const TOKEN_HEADER = 'x-revisar-token'

const delivered = atom({ plugin: 'revisar', key: 'delivered' } as const, [] as string[])

const guard = { isDelivering: false }

type InboxLite = { tasks: { sessionId: string; status: string; reviewed: number; total: number }[] }

export const parseJson = <T>(text: string | null): T | null => {
  if (text === null) {
    return null
  }
  try {
    return JSON.parse(text) as T
  } catch {
    return null
  }
}

export async function serverInfo($: EngineInterface, place: Place): Promise<ServerInfo | null> {
  const info = parseJson<ServerInfo>(await readText($, `${place.dataDir}/server.json`))

  return info !== null && typeof info.port === 'number' && typeof info.token === 'string' ? info : null
}

export async function deliverOutbox($: EngineInterface, place: Place) {
  if (guard.isDelivering) {
    return
  }
  guard.isDelivering = true
  try {
    const dir = `${place.sessionDir}/outbox`
    const entries = await $.fs.list(dir).catch(() => [])
    const names = new Set(entries.map(entry => entry.name))
    const done = new Set(await read($, delivered))
    for (const entry of entries) {
      if (!entry.name.endsWith('.json')) {
        continue
      }
      const id = entry.name.slice(0, -'.json'.length)
      if (names.has(`${id}.ack`)) {
        continue
      }
      const message = parseJson<OutboxMessage>(await readText($, `${dir}/${entry.name}`))
      if (message === null || typeof message.text !== 'string' || message.text.trim() === '') {
        continue
      }
      if (!done.has(id)) {
        await update($, delivered, list => [...list, id].slice(-500))
        void $.prompt.submit({ text: message.text, asUser: true })
      }
      await $.fs.write(`${dir}/${id}.ack`, String(await $.clock.now()))
    }
  } finally {
    guard.isDelivering = false
  }
}

export async function refreshStatus($: EngineInterface, place: Place) {
  const info = await serverInfo($, place)
  if (info === null) {
    return
  }
  try {
    const response = await $.http.fetch(`http://127.0.0.1:${info.port}/api/inbox`, {
      headers: { [TOKEN_HEADER]: info.token },
    })
    const inbox = response.ok ? parseJson<InboxLite>(response.text) : null
    if (inbox === null) {
      return
    }
    const mine = inbox.tasks.filter(task => task.sessionId === place.sessionId && task.status === 'pending')
    const [only] = mine
    $.ui.status(
      mine.length === 0
        ? undefined
        : mine.length === 1 && only !== undefined
          ? `Revisão ${only.reviewed}/${only.total} · /revisar`
          : `${mine.length} revisões pendentes · /revisar`,
    )
  } catch {
    return
  }
}

async function cliPath($: EngineInterface): Promise<string | null> {
  try {
    const stat = await $.fs.stat($.plugin.root, { resolve: true })
    const real = stat.realPath ?? $.plugin.root

    return `${real.slice(0, real.lastIndexOf('/'))}/app/bin/revisar`
  } catch {
    return null
  }
}

export async function ensureServer($: EngineInterface): Promise<boolean> {
  const bySystemd = await $.process.run(['systemctl', '--user', 'start', 'claude-revisar']).catch(() => null)
  if (bySystemd?.exitCode === 0) {
    return true
  }
  const cli = await cliPath($)
  if (cli === null) {
    return false
  }
  const byCli = await $.process.run([cli, 'start'], { timeoutMs: 10_000 }).catch(() => null)

  return byCli?.exitCode === 0
}

async function liveServer($: EngineInterface, place: Place): Promise<ServerInfo | null> {
  const info = await serverInfo($, place)
  if (info === null) {
    return null
  }
  const health = await $.http.fetch(`http://127.0.0.1:${info.port}/api/health`).catch(() => null)

  return health?.ok === true ? info : null
}

async function waitServer($: EngineInterface, place: Place): Promise<ServerInfo | null> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const info = await liveServer($, place)
    if (info !== null) {
      return info
    }
    await $.clock.sleep(250)
  }

  return null
}

export async function openApp($: EngineInterface, place: Place, taskId: number | undefined): Promise<string> {
  let info = await liveServer($, place)
  if (info === null) {
    if (!(await ensureServer($))) {
      return 'Não consegui iniciar o servidor de revisão. Rode `~/projects/claude-revisar/app/bin/revisar start` e tente de novo.'
    }
    info = await waitServer($, place)
  }
  if (info === null) {
    return 'O servidor de revisão não respondeu. Veja `journalctl --user -u claude-revisar`.'
  }
  const body = JSON.stringify(taskId === undefined ? {} : { session: place.sessionId, task: taskId })
  const response = await $.http
    .fetch(`http://127.0.0.1:${info.port}/api/window/open`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TOKEN_HEADER]: info.token },
      body,
    })
    .catch(() => null)
  if (response?.ok === true) {
    return 'Abrindo o app de revisão.'
  }
  const cli = await cliPath($)
  if (cli !== null) {
    const args = taskId === undefined ? [cli, 'open'] : [cli, 'open', '--session', place.sessionId, '--task', String(taskId)]
    const opened = await $.process.run(args, { timeoutMs: 10_000 }).catch(() => null)
    if (opened?.exitCode === 0) {
      return 'Abrindo o app de revisão.'
    }
  }

  return `O app de revisão não abriu${response === null ? '' : ` (HTTP ${response.status})`}.`
}
