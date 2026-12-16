import type { EngineInterface } from 'claude-code'

import type { SessionInfo } from '../types'
import { deliverOutbox, parseJson, refreshStatus } from './app'
import { baseName } from './paths'
import { errorText, gitInfo, placeOf, readText, resetOpenRound } from './round'
import type { Place } from './round'

const HEARTBEAT_MS = 30_000
const DELIVERY_MS = 1_000
const STATUS_MS = 5_000

const current: { place: Place | null; info: SessionInfo | null } = { place: null, info: null }

async function branchOf($: EngineInterface, dir: string): Promise<string | null> {
  try {
    const ran = await $.process.run(['git', '-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'])
    const branch = ran.stdout.trim()

    return ran.exitCode === 0 && branch !== '' && branch !== 'HEAD' ? branch : null
  } catch {
    return null
  }
}

async function describe($: EngineInterface, place: Place, now: number): Promise<SessionInfo> {
  const git = await gitInfo($, place.cwd)
  const mainRoot = git === null ? null : git.commonDir.replace(/\/\.git$/, '')
  const previous = parseJson<SessionInfo>(await readText($, `${place.sessionDir}/session.json`))

  return {
    sessionId: place.sessionId,
    cwd: place.cwd,
    project: baseName(mainRoot ?? place.cwd),
    branch: git === null ? null : await branchOf($, place.cwd),
    worktree: git !== null && mainRoot !== git.toplevel ? git.toplevel : null,
    startedAt: previous?.startedAt ?? now,
    heartbeatAt: now,
  }
}

async function writeSession($: EngineInterface, place: Place, info: SessionInfo) {
  await $.fs.write(`${place.sessionDir}/session.json`, JSON.stringify(info, null, 2))
}

// O id da sessão pode mudar sem um novo session.start (resume, processo reiniciado): segue o atual.
async function sync($: EngineInterface): Promise<Place> {
  const place = await placeOf($)
  if (current.place === null || current.info === null || current.place.sessionId !== place.sessionId) {
    const info = await describe($, place, await $.clock.now())
    current.place = place
    current.info = info
    await writeSession($, place, info)
  }

  return place
}

async function beat($: EngineInterface) {
  if (current.place === null) {
    return
  }
  const place = await sync($)
  const info = current.info
  if (info === null) {
    return
  }
  const next = { ...info, heartbeatAt: await $.clock.now() }
  current.info = next
  await writeSession($, place, next)
}

async function safely($: EngineInterface, work: () => Promise<void>) {
  try {
    await work()
  } catch (error) {
    $.ui.log(`revisar: ${errorText(error)}`, { to: 'debug' })
  }
}

export async function startSession($: EngineInterface) {
  await safely($, async () => {
    const place = await placeOf($)
    const info = await describe($, place, await $.clock.now())
    current.place = place
    current.info = info
    await writeSession($, place, info)
    $.clock.every(HEARTBEAT_MS, () => void safely($, () => beat($)))
    $.clock.every(DELIVERY_MS, () => void safely($, async () => (current.place === null ? undefined : deliverOutbox($, await sync($)))))
    $.clock.every(STATUS_MS, () => void safely($, async () => (current.place === null ? undefined : refreshStatus($, await sync($)))))
  })
}

export async function endSession($: EngineInterface, reason: string) {
  await safely($, async () => {
    if (reason === 'clear') {
      await resetOpenRound($)

      return
    }
    const { place, info } = current
    if (place !== null && info !== null) {
      await writeSession($, place, { ...info, endedAt: await $.clock.now() })
    }
  })
}
