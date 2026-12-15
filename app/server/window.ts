import { execFile, spawn } from 'node:child_process'

export type CommandResult = { code: number; stdout: string }

export type Runner = {
  run: (command: string, args: readonly string[]) => Promise<CommandResult>
  launch: (command: string, args: readonly string[]) => void
}

export type OpenTarget = { port: number; token: string; sessionId?: string; taskId?: number }

export const APP_TITLE = 'Revisões'
const APP_CLASS_PREFIX = 'chrome-127.0.0.1'
const RUN_TIMEOUT_MS = 3000

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseClients = (json: string): Record<string, unknown>[] => {
  try {
    const parsed: unknown = JSON.parse(json)

    return Array.isArray(parsed) ? parsed.filter(isRecord).filter(client => typeof client.address === 'string') : []
  } catch {
    return []
  }
}

export const findAppWindow = (json: string): string | null => {
  const clients = parseClients(json)
  const byTitle = clients.find(client => typeof client.title === 'string' && client.title.startsWith(APP_TITLE))
  const byClass = clients.find(client => typeof client.class === 'string' && client.class.startsWith(APP_CLASS_PREFIX))
  const address = (byTitle ?? byClass)?.address

  return typeof address === 'string' ? address : null
}

export const appUrl = ({ port, token, sessionId, taskId }: OpenTarget) => {
  const fragment = new URLSearchParams({ token })
  if (sessionId !== undefined) {
    fragment.set('session', sessionId)
  }
  if (taskId !== undefined) {
    fragment.set('task', String(taskId))
  }

  return `http://127.0.0.1:${port}/#${fragment.toString()}`
}

export const systemRunner: Runner = {
  run: (command, args) =>
    new Promise((done, fail) => {
      execFile(
        command,
        [...args],
        { timeout: RUN_TIMEOUT_MS, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
        (error, stdout) => {
          if (error === null) {
            done({ code: 0, stdout })
            return
          }
          if (typeof error.code === 'number') {
            done({ code: error.code, stdout })
            return
          }
          fail(error)
        },
      )
    }),
  launch: (command, args) => {
    const child = spawn(command, [...args], { detached: true, stdio: 'ignore' })
    child.on('error', error => console.error(`revisar: falha ao abrir ${command}: ${error.message}`))
    child.unref()
  },
}

const focusExisting = async (runner: Runner) => {
  const clients = await runner.run('hyprctl', ['clients', '-j']).catch(() => null)
  const address = clients !== null && clients.code === 0 ? findAppWindow(clients.stdout) : null
  if (address === null) {
    return false
  }
  const focused = await runner.run('hyprctl', ['dispatch', 'focuswindow', `address:${address}`]).catch(() => null)

  return focused !== null && focused.code === 0
}

export const openWindow = async (target: OpenTarget, runner: Runner = systemRunner): Promise<'focused' | 'launched'> => {
  if (await focusExisting(runner)) {
    return 'focused'
  }
  runner.launch('omarchy-launch-webapp', [appUrl(target)])

  return 'launched'
}
