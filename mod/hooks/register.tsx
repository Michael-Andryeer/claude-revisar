import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ReviewFile, Round, TaskName } from '../types'
import { ensureServer, openApp, refreshStatus } from './app'
import { displayPath, isWithin, normalizePath } from './paths'
import {
  EMPTY_ROUND,
  captureHooks,
  closeRound,
  errorText,
  lastClosedTaskIds,
  locateFiles,
  placeOf,
  readReview,
  reviewPath,
  rootOf,
} from './round'
import type { Place } from './round'
import { endSession, startSession } from './session'

const openRound = atom({ plugin: 'revisar', key: 'open' } as const, EMPTY_ROUND)

const ANOTAR = 'anotar'

const LINK_RE = /^https?:\/\/\S+$/i
const MAX_TITLE_CHARS = 200

const ANOTAR_DESCRIPTION = [
  'Anota os arquivos que importam na tarefa atual, com uma nota curta do porquê de cada um, para o app de revisão.',
  'Chame uma vez antes de publicar o Artifact de resumo ao fim de uma tarefa executada, listando só os arquivos que guardam regra de negócio, performance, segurança, correção de bug ou contrato entre camadas (os mesmos que entram no Artifact).',
  'A publicação do Artifact fecha a tarefa e avisa o analista que a revisão está pronta. Caminhos absolutos ou relativos ao diretório de trabalho.',
  'Quando o trabalho foi feito em várias worktrees (ou checkouts git diferentes), cada uma vira uma tarefa separada na revisão: passe tasks com a pasta de cada worktree, um título curto e o link do PR de cada uma. Com tasks, files pode vir vazio.',
].join(' ')

const ANOTAR_SCHEMA = {
  type: 'object',
  properties: {
    files: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Caminho do arquivo alterado' },
          note: { type: 'string', description: 'Uma frase curta: o que mudou e por quê' },
        },
        required: ['path', 'note'],
      },
    },
    tasks: {
      type: 'array',
      description: 'Nome e link do PR de cada tarefa: uma entrada por worktree ou checkout onde houve edição',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Pasta da worktree ou do checkout (ou qualquer caminho dentro dela)' },
          title: { type: 'string', description: 'Nome curto da tarefa, ex.: "VYR-82 · Agenda da oferta (PR #58)"' },
          link: { type: 'string', description: 'URL do PR' },
        },
        required: ['path', 'title'],
      },
    },
  },
  required: ['files'],
}

const EMPTY_INPUT = 'Passe files: [{ path, note }] com pelo menos um arquivo, ou tasks: [{ path, title, link }].'

type Notable = { path: string; important?: boolean; note?: string; noteOrder?: number }

type TaskInput = { path: string; title: string; link: string }

type Named = { path: string; root: string | null; name: TaskName; hasBadLink: boolean }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const annotate = <T extends Notable>(files: readonly T[], notes: ReadonlyMap<string, string>): T[] => {
  let next = Math.max(-1, ...files.map(entry => entry.noteOrder ?? -1)) + 1
  const orderOf = new Map<string, number>()
  for (const path of notes.keys()) {
    const entry = files.find(file => file.path === path)
    if (entry !== undefined) {
      orderOf.set(path, entry.noteOrder ?? next++)
    }
  }

  return files.map(entry => {
    const note = notes.get(entry.path)
    const noteOrder = orderOf.get(entry.path)

    return note === undefined || noteOrder === undefined ? entry : { ...entry, important: true, note, noteOrder }
  })
}

const annotateRound = (round: Round, notes: ReadonlyMap<string, string>): Round => ({
  ...round,
  files: Object.fromEntries(annotate(Object.values(round.files), notes).map(entry => [entry.path, entry])),
})

const readNotes = (input: unknown): { path: string; note: string }[] => {
  if (!Array.isArray(input)) {
    return []
  }

  return input.flatMap(item =>
    isRecord(item) && typeof item.path === 'string' && typeof item.note === 'string'
      ? [{ path: item.path, note: item.note.trim() }]
      : [],
  )
}

const readTasks = (input: unknown): TaskInput[] => {
  if (!Array.isArray(input)) {
    return []
  }

  return input.flatMap(item => {
    if (!isRecord(item) || typeof item.path !== 'string' || typeof item.title !== 'string') {
      return []
    }
    const path = item.path.trim()
    const title = item.title.trim().slice(0, MAX_TITLE_CHARS)
    const link = typeof item.link === 'string' ? item.link.trim() : ''

    return path === '' || title === '' ? [] : [{ path, title, link }]
  })
}

async function readLastReviews($: EngineInterface, place: Place): Promise<ReviewFile[]> {
  const reviews: ReviewFile[] = []
  for (const taskId of await lastClosedTaskIds($)) {
    const review = await readReview($, place, taskId)
    if (review !== null) {
      reviews.push({ ...review, taskId })
    }
  }

  return reviews
}

async function nameTasks($: EngineInterface, place: Place, tasks: readonly TaskInput[], last: readonly ReviewFile[]) {
  const knownRoots = last.flatMap(review => review.group?.root ?? []).sort((a, b) => b.length - a.length)
  const named: Named[] = []
  for (const task of tasks) {
    const path = normalizePath(task.path, place.cwd)
    const root = (await rootOf($, path)) ?? knownRoots.find(known => isWithin(path, known)) ?? null
    const isLink = LINK_RE.test(task.link)
    named.push({
      path,
      root,
      name: { title: task.title, ...(isLink ? { link: task.link } : {}) },
      hasBadLink: task.link !== '' && !isLink,
    })
  }

  return named
}

async function rootsOfRound($: EngineInterface, round: Round): Promise<Set<string>> {
  const located = await locateFiles($, Object.values(round.files))

  return new Set([...located.values()].flatMap(git => (git === null ? [] : [git.toplevel])))
}

export const register: Register = on => {
  captureHooks(on)

  on('session.start', async ($, e, next) => {
    try {
      await $.tool.register({ name: ANOTAR, description: ANOTAR_DESCRIPTION, inputSchema: ANOTAR_SCHEMA, isDeferred: false })
      await $.command.register({ name: 'revisar', description: 'Abre o app de revisão das tarefas terminadas' })
    } catch (error) {
      $.ui.log(`revisar: ${errorText(error)}`, { to: 'debug' })
    }
    await startSession($)

    return next(e)
  })

  on('session.end', async ($, e, next) => {
    await endSession($, e.reason)

    return next(e)
  })

  on('tool.check', { tool: 'mcp__revisar__anotar' }, () => ({ decision: 'allow' as const })).catch(($, e, next) =>
    next(e),
  )

  on('tool.call', { tool: 'mcp__revisar__anotar' }, async ($, e) => {
    const notes = readNotes(e.files)
    const tasks = readTasks(e.tasks)
    if (notes.length === 0 && tasks.length === 0) {
      return { deny: EMPTY_INPUT }
    }
    const place = await placeOf($)
    const open = await read($, openRound)
    const last = await readLastReviews($, place)

    const wanted = new Map(notes.map(item => [normalizePath(item.path, place.cwd), item.note]))
    const inOpen = new Map([...wanted].filter(([path]) => open.files[path] !== undefined))
    const inLast = new Map(
      [...wanted].filter(
        ([path]) => !inOpen.has(path) && last.some(review => review.files.some(entry => entry.path === path)),
      ),
    )
    const outside = [...wanted.keys()].filter(path => !inOpen.has(path) && !inLast.has(path))

    const named = await nameTasks($, place, tasks, last)
    const openRoots = named.length === 0 ? new Set<string>() : await rootsOfRound($, open)
    const namedInOpen = named.filter(task => task.root !== null && openRoots.has(task.root))
    const namedInLast = named.filter(
      task =>
        !namedInOpen.includes(task) && task.root !== null && last.some(review => review.group?.root === task.root),
    )
    const unnamed = named.filter(task => !namedInOpen.includes(task) && !namedInLast.includes(task))

    if (inOpen.size > 0 || namedInOpen.length > 0) {
      const names = Object.fromEntries(namedInOpen.flatMap(task => (task.root === null ? [] : [[task.root, task.name]])))
      await update($, openRound, round => ({
        ...annotateRound(round, inOpen),
        ...(namedInOpen.length === 0 ? {} : { names: { ...round.names, ...names } }),
      }))
    }
    for (const review of last) {
      const notesHere = new Map([...inLast].filter(([path]) => review.files.some(entry => entry.path === path)))
      const name = namedInLast.findLast(task => task.root === review.group?.root)?.name
      if (notesHere.size === 0 && name === undefined) {
        continue
      }
      const group = review.group === undefined || name === undefined ? review.group : { ...review.group, ...name }
      const rewritten: ReviewFile = { ...review, ...(group === undefined ? {} : { group }), files: annotate(review.files, notesHere) }
      await $.fs.write(reviewPath(place, review.taskId), JSON.stringify(rewritten, null, 2))
    }

    const shown = (paths: readonly string[]) => paths.map(path => displayPath(path, place.cwd, place.home)).join(', ')
    const badLinks = named.filter(task => task.hasBadLink).map(task => task.name.title)
    const parts = [
      ...(notes.length > 0 ? [`Anotados: ${inOpen.size + inLast.size}.`] : []),
      ...(outside.length > 0 ? [`Fora da rodada (não editados nesta tarefa): ${shown(outside)}.`] : []),
      ...(named.length > 0 ? [`Tarefas nomeadas: ${namedInOpen.length + namedInLast.length}.`] : []),
      ...(unnamed.length > 0 ? [`Sem arquivos editados nesta tarefa: ${shown(unnamed.map(task => task.path))}.`] : []),
      ...(badLinks.length > 0 ? [`Link ignorado (use o endereço http ou https do PR): ${badLinks.join(', ')}.`] : []),
    ]

    return { result: parts.join(' ') }
  }).catch(() => ({ deny: 'O mod revisar falhou ao anotar; a revisão vai listar os arquivos sem as notas.' }))

  on('tool.call', { tool: 'Artifact' }, async ($, e, next) => {
    const ran = await next(e)
    const isPublish = (e.action ?? 'publish') === 'publish'
    if (e.agentId !== undefined || !isPublish || ran.deny !== undefined || ran.isError === true) {
      return ran
    }
    const published = ran.result
    if (!('url' in published) || !('path' in published) || typeof published.url !== 'string') {
      return ran
    }
    try {
      if (Object.keys((await read($, openRound)).files).length > 0) {
        await ensureServer($)
        const reviews = await closeRound($, published.url, await $.clock.now())
        if (reviews.length > 0) {
          await refreshStatus($, await placeOf($))
        }
      }
    } catch (error) {
      $.ui.log(`revisar: ${errorText(error)}`, { to: 'debug' })
    }

    return ran
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'revisar' }, async $ => {
    const place = await placeOf($)
    const [first] = await lastClosedTaskIds($)

    return { text: await openApp($, place, first) }
  })
}
