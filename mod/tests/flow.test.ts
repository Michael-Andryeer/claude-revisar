import { describe, expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { ReviewFile } from '../types'
import { CWD, SESSION_DIR, SERVER, artifactResult, commandRun, editResult, peek, snapshot, world } from './world'
import type { World } from './world'

const withPeek = { plugins: [peek] }
const A = `${CWD}/src/a.ts`
const B = `${CWD}/src/b.ts`
const REPO = { toplevel: CWD, commonDir: `${CWD}/.git` }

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
    expect(review?.files.map(file => [file.displayPath, file.repoKey, file.repoPath, file.origin])).toEqual([
      ['src/a.ts', `${CWD}/.git`, 'src/a.ts', 'tool'],
      ['src/b.ts', `${CWD}/.git`, 'src/b.ts', 'tool'],
    ])
    expect(w.disk.get(review?.files[0]?.snapshot ?? '')).toBe('velho a\n')
    const state = await snapshot($)
    expect(state.closed).toEqual([1])
    expect(state.open).toEqual({ id: 2, files: {} })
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

    const ran = await $.tool.call({ tool: 'mcp__revisar__anotar', files: [] })

    expect(ran.deny).toBe('Passe files: [{ path, note }] com pelo menos um arquivo.')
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

  test('sem servidor e sem como iniciar, explica o que fazer', withPeek, async ($, on) => {
    const w = world(on, { isServerUp: false, systemctl: 5 })

    const ran = await $.command.run(commandRun('revisar'))

    expect(String((ran as { text?: string }).text)).toContain('revisar start')
    expect(w.requests.some(request => request.url.endsWith('/api/window/open'))).toBe(false)
  })
})
