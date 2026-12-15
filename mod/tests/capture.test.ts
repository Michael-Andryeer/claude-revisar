import { describe, expect, test } from 'claude-code/testing'

import { CWD, HOME, editResult, openFiles, peek, world } from './world'

const withPeek = { plugins: [peek] }

const A = `${CWD}/src/a.ts`

describe('Edit', () => {
  test('primeira edição guarda o original e a segunda não troca', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'v2\n' } })
    let original = 'v0\n'
    on('tool.call', { tool: 'Edit' }, () => {
      const answer = editResult(A, original)
      original = 'v1\n'

      return answer
    })

    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'v0', new_string: 'v1' })
    await $.tool.call({ tool: 'Edit', file_path: A, old_string: 'v1', new_string: 'v2' })

    const files = await openFiles($)
    const entry = files[A]
    expect(Object.keys(files)).toEqual([A])
    expect(entry?.origin).toBe('tool')
    expect(w.disk.get(entry?.snapshot ?? '')).toBe('v0\n')
  })

  test('edição negada, com erro ou sem mudança não entra', withPeek, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Edit' }, ($, e) => {
      if (e.file_path.endsWith('denied.ts')) {
        return { deny: 'não' }
      }
      if (e.file_path.endsWith('broken.ts')) {
        return { isError: true as const, result: 'old_string não encontrado' }
      }

      return editResult(e.file_path, 'a\n', { staged: true })
    })

    for (const name of ['denied.ts', 'broken.ts', 'same.ts']) {
      await $.tool.call({ tool: 'Edit', file_path: `${CWD}/${name}`, old_string: 'a', new_string: 'b' })
    }

    expect((await openFiles($))).toEqual({})
  })

  test('caminhos excluídos não entram', withPeek, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Edit' }, ($, e) => editResult(e.file_path, 'a\n'))

    for (const path of [
      '/tmp/x/scratchpad/page.html',
      `${HOME}/.claude/CLAUDE.md`,
      `${CWD}/.ai-plans/PLAN-x.md`,
      `${CWD}/package-lock.json`,
    ]) {
      await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b' })
    }

    expect((await openFiles($))).toEqual({})
  })

  test('caminho relativo vira absoluto pelo cwd', withPeek, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Edit' }, () => editResult(A, 'a\n'))

    await $.tool.call({ tool: 'Edit', file_path: 'src/../src/a.ts', old_string: 'a', new_string: 'b' })

    expect(Object.keys((await openFiles($)))).toEqual([A])
  })
})

describe('Write', () => {
  test('arquivo criado entra como novo, sem cópia', withPeek, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Write' }, ($, e) => ({
      result: { type: 'create' as const, filePath: e.file_path, content: e.content, structuredPatch: [], originalFile: null },
    }))

    await $.tool.call({ tool: 'Write', file_path: A, content: 'novo\n' })

    const entry = (await openFiles($))[A]
    expect(entry?.origin).toBe('new')
    expect(entry?.snapshot).toBeUndefined()
  })

  test('update grande demais cai no git HEAD', withPeek, async ($, on) => {
    const w = world(on, { gitHead: { [A]: 'do git\n' } })
    on('tool.call', { tool: 'Write' }, ($, e) => ({
      result: { type: 'update' as const, filePath: e.file_path, content: e.content, structuredPatch: [], originalFile: null },
    }))

    await $.tool.call({ tool: 'Write', file_path: A, content: 'novo\n' })

    const entry = (await openFiles($))[A]
    expect(entry?.origin).toBe('git-head')
    expect(w.disk.get(entry?.snapshot ?? '')).toBe('do git\n')
  })
})

describe('Bash', () => {
  const bashResult = (bashEditDiff: unknown) => ({
    result: { stdout: '', stderr: '', interrupted: false, bashEditDiff },
  })

  test('desfaz os hunks reportados para achar o original', withPeek, async ($, on) => {
    const w = world(on, { files: { [A]: 'a\nB\nc\n' } })
    on('tool.call', { tool: 'Bash' }, () =>
      bashResult({
        files: [{ filePath: A, hunks: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-b', '+B'] }] }],
        moreFiles: 0,
      }) as never,
    )

    await $.tool.call({ tool: 'Bash', command: "sed -i 's/b/B/' src/a.ts" })

    const entry = (await openFiles($))[A]
    expect(entry?.origin).toBe('bash-hunks')
    expect(w.disk.get(entry?.snapshot ?? '')).toBe('a\nb\nc\n')
  })

  test('sem hunks usa o git HEAD, sem git fica sem original', withPeek, async ($, on) => {
    const B = `${CWD}/src/b.ts`
    world(on, { files: { [A]: 'x\n', [B]: 'y\n' }, gitHead: { [A]: 'antes\n' } })
    on('tool.call', { tool: 'Bash' }, () => bashResult({ files: [], moreFiles: 0, changedFiles: [A, B] }) as never)

    await $.tool.call({ tool: 'Bash', command: 'npm run format' })

    const files = await openFiles($)
    expect(files[A]?.origin).toBe('git-head')
    expect(files[B]?.origin).toBe('missing')
  })

  test('arquivo criado e arquivo apagado', withPeek, async ($, on) => {
    const C = `${CWD}/src/c.ts`
    world(on, { files: { [C]: 'novo\n' } })
    on('tool.call', { tool: 'Bash' }, () =>
      bashResult({
        files: [
          { filePath: C, hunks: [], created: true },
          { filePath: A, hunks: [{ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0, lines: ['-a'] }], deleted: true },
        ],
        moreFiles: 0,
      }) as never,
    )

    await $.tool.call({ tool: 'Bash', command: 'git mv src/a.ts src/c.ts' })

    const files = await openFiles($)
    expect(files[C]?.origin).toBe('new')
    expect(files[A]?.isDeleted).toBe(true)
    expect(files[A]?.origin).toBe('bash-hunks')
  })

  test('Bash sem bashEditDiff não registra nada', withPeek, async ($, on) => {
    world(on)
    on('tool.call', { tool: 'Bash' }, () => bashResult(undefined) as never)

    await $.tool.call({ tool: 'Bash', command: 'ls' })

    expect((await openFiles($))).toEqual({})
  })
})
