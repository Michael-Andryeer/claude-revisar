import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const appDir = dirname(dirname(fileURLToPath(import.meta.url)))
const unitName = 'claude-revisar.service'
const unitTarget = join(homedir(), '.config', 'systemd', 'user', unitName)

const run = (command: string, args: string[], cwd = appDir) => {
  console.log(`$ ${command} ${args.join(' ')}`)
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}

run('npm', ['run', 'build'])
if (!existsSync(join(appDir, 'web', 'dist', 'index.html'))) {
  throw new Error('build da interface não gerou web/dist/index.html')
}

mkdirSync(dirname(unitTarget), { recursive: true })
copyFileSync(join(appDir, 'systemd', unitName), unitTarget)
console.log(`unit copiada para ${unitTarget}`)
run('systemctl', ['--user', 'daemon-reload'])
run('systemctl', ['--user', 'restart', 'claude-revisar'])

console.log(
  [
    '',
    'Pronto. Falta o mod, no prompt de uma sessão do Claude Code:',
    '  /plugin install revisar --marketplace Michael-Andryeer/claude-revisar',
    `Para desenvolver, em vez disso: em ~/.claude/settings.json, "env": { "CLAUDE_CODE_PLUGIN_DIRS": "${join(dirname(appDir), 'mod')}" }`,
    'Depois, numa sessão nova, /revisar abre o app.',
  ].join('\n'),
)
