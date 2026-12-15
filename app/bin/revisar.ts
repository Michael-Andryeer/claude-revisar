import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, openSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

import { TOKEN_HEADER } from '../shared/contracts.ts'
import type { ServerInfo } from '../shared/contracts.ts'

const UNIT = 'claude-revisar.service'
const START_TIMEOUT_MS = 5000
const POLL_MS = 200

const home = process.env.REVISAR_HOME ?? join(homedir(), '.cache', 'claude-revisar')
const serverEntry = fileURLToPath(new URL('../server/index.ts', import.meta.url))

const usage = `uso:
  revisar start                            inicia o servidor de revisão (systemd ou em segundo plano)
  revisar open [--session S --task N]      inicia e abre ou foca a janela de revisões`

const readInfo = async (): Promise<ServerInfo | null> => {
  try {
    const info: unknown = JSON.parse(await readFile(join(home, 'server.json'), 'utf8'))
    if (typeof info === 'object' && info !== null && 'port' in info && 'token' in info) {
      const { port, token } = info

      return typeof port === 'number' && typeof token === 'string' ? (info as ServerInfo) : null
    }

    return null
  } catch {
    return null
  }
}

const isHealthy = async (info: ServerInfo) => {
  try {
    const response = await fetch(`http://127.0.0.1:${info.port}/api/health`, { signal: AbortSignal.timeout(1000) })

    return response.ok
  } catch {
    return false
  }
}

const runningServer = async () => {
  const info = await readInfo()

  return info !== null && (await isHealthy(info)) ? info : null
}

const hasUnit = () => spawnSync('systemctl', ['--user', 'cat', UNIT], { stdio: 'ignore' }).status === 0

const launchServer = () => {
  if (hasUnit()) {
    const started = spawnSync('systemctl', ['--user', 'start', UNIT], { stdio: 'inherit' })
    if (started.status !== 0) {
      throw new Error(`systemctl --user start ${UNIT} falhou`)
    }
    return
  }
  mkdirSync(home, { recursive: true, mode: 0o700 })
  const log = openSync(join(home, 'server.log'), 'a', 0o600)
  const child = spawn(process.execPath, [serverEntry], { detached: true, stdio: ['ignore', log, log] })
  child.unref()
}

const ensureServer = async () => {
  const running = await runningServer()
  if (running !== null) {
    return running
  }
  launchServer()
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    await sleep(POLL_MS)
    const info = await runningServer()
    if (info !== null) {
      return info
    }
  }
  throw new Error(`o servidor não respondeu em ${START_TIMEOUT_MS / 1000} s (veja ${join(home, 'server.log')} ou journalctl --user -u claude-revisar)`)
}

const optionValue = (args: readonly string[], name: string) => {
  const index = args.indexOf(name)

  return index === -1 ? undefined : args[index + 1]
}

const parseOpenArgs = (args: readonly string[]) => {
  const session = optionValue(args, '--session')
  const task = optionValue(args, '--task')
  if ((session === undefined) !== (task === undefined)) {
    throw new Error('use --session e --task juntos')
  }
  if (session !== undefined && !/^[A-Za-z0-9_-]{1,128}$/.test(session)) {
    throw new Error(`sessão inválida: ${session}`)
  }
  if (task !== undefined && !/^[1-9]\d{0,9}$/.test(task)) {
    throw new Error(`tarefa inválida: ${task}`)
  }

  return session === undefined || task === undefined ? {} : { session, task: Number(task) }
}

const open = async (args: readonly string[]) => {
  const body = parseOpenArgs(args)
  const info = await ensureServer()
  const response = await fetch(`http://127.0.0.1:${info.port}/api/window/open`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [TOKEN_HEADER]: info.token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    throw new Error(`o servidor recusou a abertura (HTTP ${response.status})`)
  }
}

const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'start') {
    const info = await ensureServer()
    console.log(`revisar: servidor em http://127.0.0.1:${info.port}`)
    return
  }
  if (command === 'open') {
    await open(args)
    return
  }
  console.error(usage)
  process.exitCode = 2
}

main().catch(error => {
  console.error(`revisar: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
