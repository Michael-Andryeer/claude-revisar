import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

import type { BaselineOrigin, FileEntry, ReviewFile, ReviewFileEntry, Round } from '../types'
import { reverseApply } from './patch'
import { baseName, displayPath, isExcluded, normalizePath, snapshotName } from './paths'

export const EMPTY_ROUND: Round = { id: 1, files: {} }

export const openRound = atom({ plugin: 'revisar', key: 'open' } as const, EMPTY_ROUND)
export const closedTasks = atom({ plugin: 'revisar', key: 'closed' } as const, [] as number[])

export type Place = { cwd: string; home: string; dataDir: string; sessionId: string; sessionDir: string }

type Observed = {
  path: string
  original: string | null
  origin: BaselineOrigin
  isDeleted?: boolean
  key: string
}

type GitInfo = { toplevel: string; commonDir: string }

export async function placeOf($: EngineInterface): Promise<Place> {
  const [cwd, home, custom, sessionId] = await Promise.all([
    $.session.cwd(),
    $.env.get('HOME'),
    $.env.get('REVISAR_HOME'),
    $.session.id(),
  ])
  const house = home ?? ''
  const dataDir = custom ?? `${house}/.cache/claude-revisar`

  return { cwd, home: house, dataDir, sessionId, sessionDir: `${dataDir}/sessions/${sessionId}` }
}

export const reviewPath = (place: Place, taskId: number) => `${place.sessionDir}/reviews/${taskId}.json`

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function observe($: EngineInterface, work: (place: Place) => Promise<void>) {
  try {
    await work(await placeOf($))
  } catch (error) {
    $.ui.log(`revisar: ${errorText(error)}`, { to: 'debug' })
  }
}

export async function readText($: EngineInterface, path: string): Promise<string | null> {
  try {
    return await $.fs.read(path)
  } catch {
    return null
  }
}

async function fromGitHead($: EngineInterface, path: string): Promise<string | null> {
  const dir = path.slice(0, path.lastIndexOf('/')) || '/'
  try {
    const shown = await $.process.run(['git', '-C', dir, 'show', `HEAD:./${baseName(path)}`])

    return shown.exitCode === 0 && !shown.isStdoutTruncated ? shown.stdout : null
  } catch {
    return null
  }
}

export async function gitInfo($: EngineInterface, dir: string): Promise<GitInfo | null> {
  try {
    const ran = await $.process.run([
      'git',
      '-C',
      dir,
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-common-dir',
    ])
    const [toplevel, commonDir] = ran.stdout.trim().split('\n')

    return ran.exitCode === 0 && toplevel && commonDir ? { toplevel, commonDir } : null
  } catch {
    return null
  }
}

export async function recordEdit($: EngineInterface, place: Place, seen: Observed) {
  const path = normalizePath(seen.path, place.cwd)
  if (isExcluded(path, place.home)) {
    return
  }

  const current = await read($, openRound)
  const known = current.files[path]
  if (known !== undefined) {
    const isDeleted = seen.isDeleted === true
    if (Boolean(known.isDeleted) !== isDeleted) {
      await update($, openRound, round => {
        const entry = round.files[path]
        if (entry === undefined) {
          return round
        }
        const { isDeleted: _, ...rest } = entry

        return { ...round, files: { ...round.files, [path]: isDeleted ? { ...rest, isDeleted: true } : rest } }
      })
    }

    return
  }

  let origin = seen.origin
  let snapshot: string | undefined
  if (seen.original !== null && origin !== 'new') {
    const target = `${place.sessionDir}/snapshots/${current.id}-${seen.key}-${snapshotName(path)}`
    try {
      await $.fs.write(target, seen.original)
      snapshot = target
    } catch {
      origin = 'missing'
    }
  }

  await update($, openRound, round => {
    if (round.files[path] !== undefined) {
      return round
    }
    const entry: FileEntry = {
      path,
      origin,
      order: Object.keys(round.files).length,
      ...(snapshot === undefined ? {} : { snapshot }),
      ...(seen.isDeleted === true ? { isDeleted: true } : {}),
    }

    return { ...round, files: { ...round.files, [path]: entry } }
  })
}

async function toReviewEntries($: EngineInterface, place: Place, round: Round): Promise<ReviewFileEntry[]> {
  const byDir = new Map<string, GitInfo | null>()
  const entries: ReviewFileEntry[] = []
  for (const entry of Object.values(round.files)) {
    const dir = entry.path.slice(0, entry.path.lastIndexOf('/')) || '/'
    if (!byDir.has(dir)) {
      byDir.set(dir, entry.isDeleted === true ? null : await gitInfo($, dir))
    }
    const git = byDir.get(dir) ?? null
    const isInside = git !== null && entry.path.startsWith(`${git.toplevel}/`)
    entries.push({
      ...entry,
      displayPath: displayPath(entry.path, place.cwd, place.home),
      repoKey: isInside ? git.commonDir : null,
      repoPath: isInside ? entry.path.slice(git.toplevel.length + 1) : null,
    })
  }

  return entries
}

export async function closeRound($: EngineInterface, artifactUrl: string, now: number): Promise<ReviewFile | null> {
  const closed: { round: Round | null } = { round: null }
  await update($, openRound, round => {
    if (Object.keys(round.files).length === 0) {
      closed.round = null

      return round
    }
    closed.round = round

    return { id: round.id + 1, files: {} }
  })
  const round = closed.round
  if (round === null) {
    return null
  }

  const place = await placeOf($)
  const review: ReviewFile = {
    taskId: round.id,
    sessionId: place.sessionId,
    closedAt: now,
    artifactUrl,
    files: await toReviewEntries($, place, round),
  }
  await $.fs.write(reviewPath(place, round.id), JSON.stringify(review, null, 2))
  await update($, closedTasks, list => [...list.filter(id => id !== round.id), round.id])

  return review
}

export async function resetOpenRound($: EngineInterface) {
  await update($, openRound, round => ({ id: round.id + 1, files: {} }))
}

export function captureHooks(on: On) {
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const ran = await next(e)
    await observe($, async place => {
      if (ran.deny !== undefined || ran.isError === true || ran.result.staged === true) {
        return
      }
      const original = ran.result.originalFile
      await recordEdit($, place, {
        path: e.file_path,
        original,
        origin: original === null ? 'new' : 'tool',
        key: e.tool_use_id,
      })
    })

    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const ran = await next(e)
    await observe($, async place => {
      if (ran.deny !== undefined || ran.isError === true || ran.result.staged === true) {
        return
      }
      const { type, originalFile } = ran.result
      if (type === 'create') {
        await recordEdit($, place, { path: e.file_path, original: null, origin: 'new', key: e.tool_use_id })

        return
      }
      const path = normalizePath(e.file_path, place.cwd)
      const original = originalFile ?? (await fromGitHead($, path))
      await recordEdit($, place, {
        path,
        original,
        origin: originalFile !== null ? 'tool' : original !== null ? 'git-head' : 'missing',
        key: e.tool_use_id,
      })
    })

    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'NotebookEdit' }, async ($, e, next) => {
    const ran = await next(e)
    await observe($, async place => {
      if (ran.deny !== undefined || ran.isError === true || ran.result.error) {
        return
      }
      await recordEdit($, place, {
        path: e.notebook_path,
        original: ran.result.original_file,
        origin: 'tool',
        key: e.tool_use_id,
      })
    })

    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    await observe($, async place => {
      if (ran.deny !== undefined || ran.isError === true) {
        return
      }
      const diff = ran.result.bashEditDiff
      if (diff === undefined) {
        return
      }
      const byPath = new Map(diff.files.map(file => [normalizePath(file.filePath, place.cwd), file]))
      const changed = (diff.changedFiles ?? diff.files.map(file => file.filePath)).map(path =>
        normalizePath(path, place.cwd),
      )

      for (const path of new Set(changed)) {
        if (isExcluded(path, place.home)) {
          continue
        }
        const exists = await $.fs.exists(path)
        const known = (await read($, openRound)).files[path]
        const file = byPath.get(path)
        let original: string | null = null
        let origin: BaselineOrigin = 'missing'

        if (known === undefined) {
          if (file?.created === true) {
            origin = 'new'
          } else {
            if (file !== undefined && file.hunks.length > 0) {
              const current = exists ? await readText($, path) : ''
              original = current === null ? null : reverseApply(current, file.hunks)
              origin = 'bash-hunks'
            }
            if (original === null) {
              original = await fromGitHead($, path)
              origin = original === null ? 'missing' : 'git-head'
            }
          }
        }

        await recordEdit($, place, { path, original, origin, isDeleted: !exists, key: e.tool_use_id })
      }
    })

    return ran
  }).catch(($, e, next) => next(e))
}
