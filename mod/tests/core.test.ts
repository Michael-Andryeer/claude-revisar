import { describe, expect, test } from 'claude-code/testing'

import { splitLines } from '../hooks/text'
import { reverseApply } from '../hooks/patch'
import { displayPath, isExcluded, normalizePath, snapshotName } from '../hooks/paths'

describe('splitLines', () => {
  test('normaliza CRLF e ignora a quebra final', async () => {
    expect(splitLines('a\r\nb\r\n')).toEqual(['a', 'b'])
    expect(splitLines('a\r\nb')).toEqual(['a', 'b'])
    expect(splitLines('')).toEqual([])
  })
})

describe('reverseApply', () => {
  test('desfaz um hunk de troca', async () => {
    const hunks = [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ['-b', '+B'] }]
    expect(reverseApply('a\nB\nc\n', hunks)).toBe('a\nb\nc\n')
  })

  test('desfaz hunks com contexto, inserção e remoção', async () => {
    const hunks = [
      { oldStart: 1, oldLines: 3, newStart: 1, newLines: 2, lines: [' a', '-b', ' c'] },
      { oldStart: 5, oldLines: 1, newStart: 4, newLines: 2, lines: [' e', '+f'] },
    ]
    expect(reverseApply('a\nc\nd\ne\nf\n', hunks)).toBe('a\nb\nc\nd\ne\n')
  })

  test('arquivo criado volta a vazio', async () => {
    const hunks = [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+x', '+y'] }]
    expect(reverseApply('x\ny\n', hunks)).toBe('')
  })

  test('arquivo apagado volta ao conteúdo', async () => {
    const hunks = [{ oldStart: 1, oldLines: 2, newStart: 0, newLines: 0, lines: ['-x', '-y'] }]
    expect(reverseApply('', hunks)).toBe('x\ny\n')
  })

  test('hunk que não casa devolve null', async () => {
    const hunks = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+Z'] }]
    expect(reverseApply('a\n', hunks)).toBeNull()
  })
})

describe('paths', () => {
  const home = '/home/u'

  test('exclui temporários, configs do Claude, planos e lockfiles', async () => {
    expect(isExcluded('/tmp/x/x/scratchpad/page.html', home)).toBe(true)
    expect(isExcluded('/home/u/.claude/CLAUDE.md', home)).toBe(true)
    expect(isExcluded('/home/u/projects/.ai-plans/PLAN-x.md', home)).toBe(true)
    expect(isExcluded('/home/u/projects/web/package-lock.json', home)).toBe(true)
    expect(isExcluded('/home/u/projects/web/src/app/page.tsx', home)).toBe(false)
    expect(isExcluded('/home/u/projects/.claude-notes/a.md', home)).toBe(false)
  })

  test('normaliza caminhos relativos e com ..', async () => {
    expect(normalizePath('src/../src/./a.ts', '/r/app/')).toBe('/r/app/src/a.ts')
    expect(normalizePath('/r//b.ts', '/x')).toBe('/r/b.ts')
  })

  test('mostra o caminho relativo ao cwd ou com ~', async () => {
    expect(displayPath('/home/u/projects/web/a.ts', '/home/u/projects', home)).toBe('web/a.ts')
    expect(displayPath('/home/u/other/a.ts', '/home/u/projects', home)).toBe('~/other/a.ts')
    expect(displayPath('/srv/a.ts', '/home/u/projects', home)).toBe('/srv/a.ts')
  })

  test('nome do snapshot é estável e seguro', async () => {
    expect(snapshotName('/r/a b.ts')).toBe(snapshotName('/r/a b.ts'))
    expect(snapshotName('/r/a b.ts')).toMatch(/^[0-9a-f]{8}-a_b\.ts\.txt$/)
    expect(snapshotName('/r/a.ts')).not.toBe(snapshotName('/s/a.ts'))
  })
})
