import { describe, expect, test } from 'vitest'

import {
  ALIVE_WINDOW_MS,
  countReview,
  formatCommentsMessage,
  isConcluded,
  isSessionAlive,
  orderedFiles,
  overlapKey,
  taskIdentity,
  taskLabel,
  taskName,
} from './contracts.ts'
import type { ReviewComment, ReviewFileEntry } from './contracts.ts'

const entry = (path: string, extra: Partial<ReviewFileEntry> = {}): ReviewFileEntry => ({
  path: `/r/${path}`,
  displayPath: path,
  repoKey: '/r/.git',
  repoPath: path,
  origin: 'tool',
  order: 0,
  ...extra,
})

const comment = (path: string, text: string, extra: Partial<ReviewComment> = {}): ReviewComment => ({
  id: `${path}:${text}`,
  path: `/r/${path}`,
  text,
  createdAt: 1,
  ...extra,
})

describe('orderedFiles', () => {
  test('importantes pela ordem da nota, depois o resto pela ordem de edição', () => {
    const files = [
      entry('c.ts', { order: 0 }),
      entry('b.ts', { order: 1, important: true, noteOrder: 1 }),
      entry('a.ts', { order: 2, important: true, noteOrder: 0 }),
      entry('d.ts', { order: 3 }),
    ]
    expect(orderedFiles(files).map(file => file.displayPath)).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts'])
  })
})

describe('countReview e isConcluded', () => {
  const files = [
    { path: 'a', isUnchanged: false },
    { path: 'b', isUnchanged: false },
    { path: 'c', isUnchanged: true },
  ]

  test('arquivo sem diferença final não conta', () => {
    expect(countReview(files, { a: true })).toEqual({ total: 2, reviewed: 1 })
    expect(isConcluded(files, { a: true })).toBe(false)
    expect(isConcluded(files, { a: true, b: true })).toBe(true)
  })

  test('tarefa só com arquivos sem diferença já está concluída', () => {
    expect(isConcluded([{ path: 'c', isUnchanged: true }], {})).toBe(true)
  })
})

describe('overlapKey', () => {
  test('mesmo arquivo em worktrees diferentes do mesmo repositório tem a mesma chave', () => {
    const main = { path: '/r/src/a.ts', repoKey: '/r/.git', repoPath: 'src/a.ts' }
    const worktree = { path: '/wt/feat/src/a.ts', repoKey: '/r/.git', repoPath: 'src/a.ts' }
    expect(overlapKey(main)).toBe(overlapKey(worktree))
  })

  test('fora de git usa o caminho absoluto', () => {
    expect(overlapKey({ path: '/x/a.ts', repoKey: null, repoPath: null })).toBe('/x/a.ts')
  })
})

describe('isSessionAlive', () => {
  test('viva com batimento recente e sem fim', () => {
    expect(isSessionAlive({ heartbeatAt: 1_000 }, 1_000 + ALIVE_WINDOW_MS)).toBe(true)
  })

  test('encerrada por fim declarado ou batimento antigo', () => {
    expect(isSessionAlive({ heartbeatAt: 1_000, endedAt: 2_000 }, 2_000)).toBe(false)
    expect(isSessionAlive({ heartbeatAt: 1_000 }, 1_001 + ALIVE_WINDOW_MS)).toBe(false)
  })
})

describe('formatCommentsMessage', () => {
  const task = {
    project: 'api',
    branch: 'feat-limite',
    taskId: 3,
    files: [
      entry('src/limite.ts', { order: 1 }),
      entry('src/pedido.service.ts', { order: 0, important: true, noteOrder: 0 }),
    ],
  }

  test('agrupa na ordem da lista e por linha, com lado original indicado', () => {
    const text = formatCommentsMessage(task, [
      comment('src/limite.ts', 'faltou teste'),
      comment('src/pedido.service.ts', 'e se o cliente não tiver limite?', { line: 18, side: 'final' }),
      comment('src/pedido.service.ts', 'por que tirar a constante?', { line: 7, side: 'original' }),
    ])
    expect(text).toBe(
      [
        'Comentários da revisão (api · feat-limite · tarefa 3):',
        '- `src/pedido.service.ts` linha 7 do original: por que tirar a constante?',
        '- `src/pedido.service.ts` linha 18: e se o cliente não tiver limite?',
        '- `src/limite.ts`: faltou teste',
      ].join('\n'),
    )
  })

  test('comentário de várias linhas fica indentado', () => {
    const text = formatCommentsMessage(task, [comment('src/limite.ts', 'primeira\nsegunda')])
    expect(text.split('\n').slice(1)).toEqual(['- `src/limite.ts`: primeira', '  segunda'])
  })

  test('rótulo sem branch', () => {
    expect(taskLabel({ project: 'projects', branch: null, taskId: 1 })).toBe('projects · tarefa 1')
  })

  test('identifica a tarefa com título, link do PR e worktree', () => {
    const text = formatCommentsMessage(
      {
        ...task,
        branch: 'feat/vyr-82-agenda',
        worktree: '/r/.worktrees/vyr-82',
        title: 'VYR-82 · Agenda da oferta (PR #58)',
        link: 'https://github.com/o/r/pull/58',
      },
      [comment('src/limite.ts', 'faltou teste')],
    )
    expect(text).toBe(
      [
        'Comentários da revisão (api · feat/vyr-82-agenda · tarefa 3):',
        'Título: VYR-82 · Agenda da oferta (PR #58)',
        'PR: https://github.com/o/r/pull/58',
        'Worktree: /r/.worktrees/vyr-82',
        '- `src/limite.ts`: faltou teste',
      ].join('\n'),
    )
  })
})

describe('taskIdentity e taskName', () => {
  const session = { project: 'vyora', branch: 'main', worktree: null }

  test('sem grupo, usa projeto, branch e worktree da sessão', () => {
    expect(taskIdentity(session, undefined)).toEqual({ project: 'vyora', branch: 'main', worktree: null })
  })

  test('com grupo, branch e worktree vêm do grupo, e o projeto só quando ele tem um', () => {
    const group = { root: '/v/.worktrees/a', project: 'vyora', branch: null, worktree: '/v/.worktrees/a', title: 'VYR-82', link: 'https://x/pull/1' }
    expect(taskIdentity(session, group)).toEqual({
      project: 'vyora',
      branch: null,
      worktree: '/v/.worktrees/a',
      title: 'VYR-82',
      link: 'https://x/pull/1',
    })
    expect(taskIdentity(session, { root: null, project: null, branch: null, worktree: null })).toEqual({
      project: 'vyora',
      branch: null,
      worktree: null,
    })
  })

  test('nome da tarefa é o título, senão o rótulo', () => {
    expect(taskName({ project: 'vyora', branch: 'feat', taskId: 2, title: 'VYR-82' })).toBe('VYR-82')
    expect(taskName({ project: 'vyora', branch: 'feat', taskId: 2 })).toBe('vyora · feat · tarefa 2')
  })
})
