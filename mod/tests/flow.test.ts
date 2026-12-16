import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { ReviewFile } from '../types'
import { CWD, SESSION_DIR, SERVER, artifactResult, commandRun, editResult, peek, snapshot, world } from './world'
import type { World } from './world'

const withPeek = { plugins: [peek] }
const A = `${CWD}/src/a.ts`
const B = `${CWD}/src/b.ts`
const REPO = { toplevel: CWD, commonDir: `${CWD}/.git` }
const W82 = `${CWD}/.worktrees/vyr-82`
const W84 = `${CWD}/.worktrees/vyr-84`
const WORKTREES = [
  REPO,
  { toplevel: W82, commonDir: `${CWD}/.git`, branch: 'feat/vyr-82-agenda' },
  { toplevel: W84, commonDir: `${CWD}/.git`, branch: 'feat/vyr-84-limite' },
]
const PR = 'https://github.com/o/r/pull/58'

const editing = (on: On, originals: Record<string, string>) => {
  on('tool.call', { tool: 'Edit' }, ($, e) => editResult(e.file_path, originals[e.file_path] ?? null))
  on('tool.call', { tool: 'Artifact' }, () => artifactResult())
}

const reviewOf = (w: World, taskId: number) => {
  const text = w.disk.get(`${SESSION_DIR}/reviews/${taskId}.json`)

  return text === undefined ? undefined : (JSON.parse(text) as ReviewFile)
}

describe('publicação do Artifact', () => {
  test('grava a revisão da tarefa em disco com os dados de git e abre a próxima', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'novo a\n', [B]: 'novo b\n' }, repos: [REPO] })
    editing(on, { [A]: 'velho a\n', [B]: 'velho b\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: B, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })

    const review = reviewOf(w, 1)
    expect(review).toMatchObject({ taskId: 1, sessionId: 'sess', closedAt: 1_000, artifactUrl: 'https://claude.ai/artifact/abc' })
    expect(review?.group).toEqual({ root: CWD, project: 'proj', branch: 'main', worktree: null })
    expect(review?.files.map(file => [file.displayPath, file.repoKey, file.repoPath, file.origin])).toEqual([
      ['src/a.ts', `${CWD}/.git`, 'src/a.ts', 'tool'],
      ['src/b.ts', `${CWD}/.git`, 'src/b.ts', 'tool'],
    ])
    expect(w.disk.get(review?.files[0]?.snapshot ?? '')).toBe('velho a\n')
    const state = await snapshot($)
    expect(state.closed).toEqual([1])
    expect(state.last).toEqual([1])
    expect(state.open).toEqual({ id: 2, files: {} })
    expect(w.disk.has(`${SESSION_DIR}/reviews/2.json`)).toBe(false)
  })

  test('garante o servidor antes de gravar a revisão', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'novo\n' } })
    editing(on, { [A]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })

    expect(w.commands).toContainEqual(['systemctl', '--user', 'start', 'claude-revisar'])
    expect(reviewOf(w, 1)?.files[0]).toMatchObject({ repoKey: null, repoPath: null })
  })

  test('rodada vazia não grava nada nem sobe o servidor', withPeek, async ($, on) => {
    const w = world(on)
    editing(on, {})

    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/painel.html' })

    expect([...w.disk.keys()].some(path => path.includes('/reviews/'))).toBe(false)
    expect(w.commands.some(command => command[0] === 'systemctl')).toBe(false)
  })

  test('ações que não são publicação não fecham a rodada', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'novo\n' } })
    editing(on, { [A]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', action: 'list' })

    expect(reviewOf(w, 1)).toBeUndefined()
    expect(Object.keys((await snapshot($)).open?.files ?? {})).toEqual([A])
  })

  test('duas tarefas seguidas ficam as duas em disco', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'novo\n', [B]: 'novo\n' } })
    editing(on, { [A]: 'velho\n', [B]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/um.html' })
    await $.tool.call({ tool: 'Edit', file_path: B, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/dois.html' })

    expect(reviewOf(w, 1)?.files.map(file => file.path)).toEqual([A])
    expect(reviewOf(w, 2)?.files.map(file => file.path)).toEqual([B])
    expect((await snapshot($)).closed).toEqual([1, 2])
  })

  test('cada worktree vira uma tarefa, com a branch e os caminhos da própria worktree', withPeek, async ($, on) => {
    const a = `${W82}/src/a.ts`
    const b = `${W84}/src/b.ts`
    const c = `${W82}/src/c.ts`
    const w = world(on, { files: { [a]: 'novo\n', [b]: 'novo\n', [c]: 'novo\n' }, repos: WORKTREES })
    editing(on, { [a]: 'velho\n', [b]: 'velho\n', [c]: 'velho\n' })

    for (const path of [a, b, c]) {
      await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'velho', new_string: 'novo' })
    }
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/lote.html' })

    expect(reviewOf(w, 1)).toMatchObject({
      taskId: 1,
      artifactUrl: 'https://claude.ai/artifact/abc',
      group: { root: W82, project: 'proj', branch: 'feat/vyr-82-agenda', worktree: W82 },
    })
    expect(reviewOf(w, 1)?.files.map(file => [file.displayPath, file.repoKey, file.repoPath])).toEqual([
      ['src/a.ts', `${CWD}/.git`, 'src/a.ts'],
      ['src/c.ts', `${CWD}/.git`, 'src/c.ts'],
    ])
    expect(reviewOf(w, 2)).toMatchObject({
      taskId: 2,
      artifactUrl: 'https://claude.ai/artifact/abc',
      group: { root: W84, branch: 'feat/vyr-84-limite', worktree: W84 },
    })
    expect(reviewOf(w, 2)?.files.map(file => file.path)).toEqual([b])
    const state = await snapshot($)
    expect(state.closed).toEqual([1, 2])
    expect(state.last).toEqual([1, 2])
    expect(state.open).toEqual({ id: 3, files: {} })
  })

  test('arquivos fora de git ficam numa tarefa própria', withPeek, async ($, on) => {
    const loose = '/srv/notas/x.md'
    const w = world(on, { files: { [A]: 'novo\n', [loose]: 'novo\n' }, repos: [REPO] })
    editing(on, { [A]: 'velho\n', [loose]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: loose, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })

    expect(reviewOf(w, 1)?.files.map(file => file.path)).toEqual([A])
    expect(reviewOf(w, 2)?.group).toEqual({ root: null, project: null, branch: null, worktree: null })
    expect(reviewOf(w, 2)?.files.map(file => [file.displayPath, file.repoKey])).toEqual([[loose, null]])
  })

  test('ids novos não reaproveitam revisões já gravadas em disco por fora', withPeek, async ($, on) => {
    const a = `${W82}/src/a.ts`
    const b = `${W84}/src/b.ts`
    const outside = { taskId: 3, sessionId: 'sess', closedAt: 1, artifactUrl: 'x', files: [] }
    const w = world(on, {
      files: {
        [a]: 'novo\n',
        [b]: 'novo\n',
        [`${SESSION_DIR}/reviews/1.json`]: '{}',
        [`${SESSION_DIR}/reviews/1.state.json`]: '{}',
        [`${SESSION_DIR}/reviews/3.json`]: JSON.stringify(outside),
      },
      repos: WORKTREES,
    })
    editing(on, { [a]: 'velho\n', [b]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: a, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: b, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })

    expect(w.disk.get(`${SESSION_DIR}/reviews/1.json`)).toBe('{}')
    expect(reviewOf(w, 3)).toEqual(outside)
    expect(reviewOf(w, 4)?.files.map(file => file.path)).toEqual([a])
    expect(reviewOf(w, 5)?.files.map(file => file.path)).toEqual([b])
    const state = await snapshot($)
    expect(state.last).toEqual([4, 5])
    expect(state.open).toEqual({ id: 6, files: {} })
  })

  test('status line mostra a revisão pendente desta sessão', withPeek, async ($, on) => {
    const w = world(on, {
      files: { [A]: 'novo\n' },
      inbox: [
        { sessionId: 'sess', status: 'pending', reviewed: 0, total: 1 },
        { sessionId: 'outra', status: 'pending', reviewed: 0, total: 5 },
      ],
    })
    editing(on, { [A]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })

    expect(w.status[w.status.length - 1]).toBe('Revisão 0/1 · /revisar')
    expect(w.requests.find(request => request.url.endsWith('/api/inbox'))?.headers['x-revisar-token']).toBe(SERVER.token)
  })
})

describe('anotar', () => {
  test('marca importantes na ordem e avisa quem está fora da tarefa', withPeek, async ($, on) => {
    world(on, { files: { [A]: 'novo\n', [B]: 'novo\n' } })
    editing(on, { [A]: 'velho\n', [B]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: B, old_string: 'velho', new_string: 'novo' })
    const ran = await $.tool.call({
      tool: 'mcp__revisar__anotar',
      files: [
        { path: 'src/b.ts', note: 'regra de limite mudou' },
        { path: A, note: 'contrato novo' },
        { path: 'src/c.ts', note: 'não editado' },
      ],
    })

    expect(ran.result).toBe('Anotados: 2. Fora da rodada (não editados nesta tarefa): src/c.ts.')
    const files = (await snapshot($)).open?.files ?? {}
    expect(files[B]).toMatchObject({ important: true, note: 'regra de limite mudou', noteOrder: 0 })
    expect(files[A]).toMatchObject({ important: true, note: 'contrato novo', noteOrder: 1 })
  })

  test('depois da publicação reescreve a revisão em disco', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'novo\n' } })
    editing(on, { [A]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })
    const ran = await $.tool.call({ tool: 'mcp__revisar__anotar', files: [{ path: A, note: 'atrasado' }] })

    expect(ran.result).toBe('Anotados: 1.')
    expect(reviewOf(w, 1)?.files[0]).toMatchObject({ important: true, note: 'atrasado', noteOrder: 0 })
  })

  test('entrada vazia é recusada', withPeek, async ($, on) => {
    world(on)

    const ran = await $.tool.call({ tool: 'mcp__revisar__anotar', files: [], tasks: [{ path: CWD, title: '  ' }] })

    expect(ran.deny).toBe('Passe files: [{ path, note }] com pelo menos um arquivo, ou tasks: [{ path, title, link }].')
  })

  test('tasks dá título e link às tarefas de cada worktree; files pode vir vazio', withPeek, async ($, on) => {
    const a = `${W82}/src/a.ts`
    const b = `${W84}/src/b.ts`
    const w = world(on, {
      files: { [a]: 'novo\n', [b]: 'novo\n' },
      repos: [...WORKTREES, { toplevel: `${CWD}/.worktrees/vyr-99`, commonDir: `${CWD}/.git` }],
    })
    editing(on, { [a]: 'velho\n', [b]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: a, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: b, old_string: 'velho', new_string: 'novo' })
    const ran = await $.tool.call({
      tool: 'mcp__revisar__anotar',
      files: [],
      tasks: [
        { path: W82, title: ' VYR-82 · Agenda da oferta (PR #58) ', link: PR },
        { path: `${W84}/src`, title: 'VYR-84 · Limite', link: 'javascript:alert(1)' },
        { path: '.worktrees/vyr-99', title: 'VYR-99' },
      ],
    })

    expect(ran.result).toBe(
      'Tarefas nomeadas: 2. Sem arquivos editados nesta tarefa: .worktrees/vyr-99. Link ignorado (use o endereço http ou https do PR): VYR-84 · Limite.',
    )
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/lote.html' })

    expect(reviewOf(w, 1)?.group).toEqual({
      root: W82,
      project: 'proj',
      branch: 'feat/vyr-82-agenda',
      worktree: W82,
      title: 'VYR-82 · Agenda da oferta (PR #58)',
      link: PR,
    })
    expect(reviewOf(w, 2)?.group).toEqual({
      root: W84,
      project: 'proj',
      branch: 'feat/vyr-84-limite',
      worktree: W84,
      title: 'VYR-84 · Limite',
    })
    expect((await snapshot($)).open).toEqual({ id: 3, files: {} })
  })

  test('depois da publicação, aplica notas e títulos às tarefas do último fechamento', withPeek, async ($, on) => {
    const a = `${W82}/src/a.ts`
    const b = `${W84}/src/b.ts`
    const w = world(on, { files: { [a]: 'novo\n', [b]: 'novo\n' }, repos: WORKTREES })
    editing(on, { [a]: 'velho\n', [b]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: a, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: b, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/lote.html' })
    const ran = await $.tool.call({
      tool: 'mcp__revisar__anotar',
      files: [{ path: b, note: 'regra do limite' }],
      tasks: [{ path: `${W82}/src/a.ts`, title: 'VYR-82', link: PR }],
    })

    expect(ran.result).toBe('Anotados: 1. Tarefas nomeadas: 1.')
    expect(reviewOf(w, 1)?.group).toMatchObject({ branch: 'feat/vyr-82-agenda', title: 'VYR-82', link: PR })
    expect(reviewOf(w, 1)?.files[0]?.important).toBeUndefined()
    expect(reviewOf(w, 2)?.group?.title).toBeUndefined()
    expect(reviewOf(w, 2)?.files[0]).toMatchObject({ important: true, note: 'regra do limite', noteOrder: 0 })
  })
})

describe('/revisar', () => {
  test('pede ao servidor para abrir a janela na última tarefa', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'novo\n' } })
    editing(on, { [A]: 'velho\n' })
    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/resumo.html' })

    const ran = await $.command.run(commandRun('revisar'))

    expect(ran).toMatchObject({ text: 'Abrindo o app de revisão.' })
    const open = w.requests.find(request => request.url === `http://127.0.0.1:${SERVER.port}/api/window/open`)
    expect(open).toMatchObject({ method: 'POST', body: JSON.stringify({ session: 'sess', task: 1 }) })
    expect(open?.headers['x-revisar-token']).toBe(SERVER.token)
  })

  test('abre a primeira tarefa do último fechamento', withPeek, async ($, on) => {
    const a = `${W82}/src/a.ts`
    const b = `${W84}/src/b.ts`
    const w = world(on, { files: { [a]: 'novo\n', [b]: 'novo\n', [A]: 'novo\n' }, repos: WORKTREES })
    editing(on, { [a]: 'velho\n', [b]: 'velho\n', [A]: 'velho\n' })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/um.html' })
    await $.tool.call({ tool: 'Edit', file_path: a, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Edit', file_path: b, old_string: 'velho', new_string: 'novo' })
    await $.tool.call({ tool: 'Artifact', file_path: '/tmp/x/scratchpad/lote.html' })
    await $.command.run(commandRun('revisar'))

    expect((await snapshot($)).closed).toEqual([1, 2, 3])
    const open = w.requests.find(request => request.url.endsWith('/api/window/open'))
    expect(open?.body).toBe(JSON.stringify({ session: 'sess', task: 2 }))
  })

  test('sem servidor e sem como iniciar, explica o que fazer', withPeek, async ($, on) => {
    const w = world(on, { isServerUp: false, systemctl: 5 })

    const ran = await $.command.run(commandRun('revisar'))

    expect(String((ran as { text?: string }).text)).toContain('revisar start')
    expect(w.requests.some(request => request.url.endsWith('/api/window/open'))).toBe(false)
  })
})
