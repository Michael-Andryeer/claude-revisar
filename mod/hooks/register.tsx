import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { ReviewFile, Round } from '../types'
import { ensureServer, openApp, parseJson, refreshStatus } from './app'
import { displayPath, normalizePath } from './paths'
import { EMPTY_ROUND, captureHooks, closeRound, errorText, placeOf, readText, reviewPath } from './round'
import { endSession, startSession } from './session'

const openRound = atom({ plugin: 'revisar', key: 'open' } as const, EMPTY_ROUND)
const closedTasks = atom({ plugin: 'revisar', key: 'closed' } as const, [] as number[])

const ANOTAR = 'anotar'

const ANOTAR_DESCRIPTION = [
  'Anota os arquivos que importam na tarefa atual, com uma nota curta do porquê de cada um, para o app de revisão.',
  'Chame uma vez antes de publicar o Artifact de resumo ao fim de uma tarefa executada, listando só os arquivos que guardam regra de negócio, performance, segurança, correção de bug ou contrato entre camadas (os mesmos que entram no Artifact).',
  'A publicação do Artifact fecha a tarefa e avisa o analista que a revisão está pronta. Caminhos absolutos ou relativos ao diretório de trabalho.',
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
  },
  required: ['files'],
}

type Notable = { path: string; important?: boolean; note?: string; noteOrder?: number }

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
    typeof item === 'object' &&
    item !== null &&
    typeof (item as { path?: unknown }).path === 'string' &&
    typeof (item as { note?: unknown }).note === 'string'
      ? [{ path: (item as { path: string }).path, note: (item as { note: string }).note.trim() }]
      : [],
  )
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
    if (notes.length === 0) {
      return { deny: 'Passe files: [{ path, note }] com pelo menos um arquivo.' }
    }
    const place = await placeOf($)
    const wanted = new Map(notes.map(item => [normalizePath(item.path, place.cwd), item.note]))
    const open = await read($, openRound)
    const lastTask = (await read($, closedTasks)).at(-1)
    const lastPath = lastTask === undefined ? null : reviewPath(place, lastTask)
    const last = lastPath === null ? null : parseJson<ReviewFile>(await readText($, lastPath))
    const inOpen = new Map([...wanted].filter(([path]) => open.files[path] !== undefined))
    const inLast = new Map(
      [...wanted].filter(([path]) => !inOpen.has(path) && last?.files.some(entry => entry.path === path) === true),
    )
    const outside = [...wanted.keys()].filter(path => !inOpen.has(path) && !inLast.has(path))

    if (inOpen.size > 0) {
      await update($, openRound, round => annotateRound(round, inOpen))
    }
    if (last !== null && lastPath !== null && inLast.size > 0) {
      await $.fs.write(lastPath, JSON.stringify({ ...last, files: annotate(last.files, inLast) }, null, 2))
    }

    const shown = outside.map(path => displayPath(path, place.cwd, place.home))
    const tail = shown.length > 0 ? ` Fora da rodada (não editados nesta tarefa): ${shown.join(', ')}.` : ''

    return { result: `Anotados: ${inOpen.size + inLast.size}.${tail}` }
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
        const review = await closeRound($, published.url, await $.clock.now())
        if (review !== null) {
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
    const lastTask = (await read($, closedTasks)).at(-1)

    return { text: await openApp($, place, lastTask) }
  })
}
