import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'
import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker'
import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker'
import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker'

const CSS_LABELS = new Set(['css', 'scss', 'less'])
const HTML_LABELS = new Set(['html', 'handlebars', 'razor'])
const TS_LABELS = new Set(['typescript', 'javascript'])

self.MonacoEnvironment = {
  getWorker: (_workerId: string, label: string) => {
    if (label === 'json') {
      return new JsonWorker()
    }
    if (CSS_LABELS.has(label)) {
      return new CssWorker()
    }
    if (HTML_LABELS.has(label)) {
      return new HtmlWorker()
    }
    if (TS_LABELS.has(label)) {
      return new TsWorker()
    }

    return new EditorWorker()
  },
}

// The diff shows files outside any project context, so diagnostics would only paint false errors.
const silenced = { noSemanticValidation: true, noSyntaxValidation: true, noSuggestionDiagnostics: true }
monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions(silenced)
monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions(silenced)
monaco.languages.json.jsonDefaults.setDiagnosticsOptions({ validate: false })
monaco.languages.css.cssDefaults.setOptions({ validate: false })
monaco.languages.css.scssDefaults.setOptions({ validate: false })
monaco.languages.css.lessDefaults.setOptions({ validate: false })

monaco.editor.defineTheme('revisar-light', {
  base: 'vs',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#ffffff',
    'editorGutter.background': '#ffffff',
    'editorLineNumber.foreground': '#9aa0ab',
    'editorLineNumber.activeForeground': '#1a1d24',
    'editor.lineHighlightBackground': '#f3f5f9',
    'editor.lineHighlightBorder': '#00000000',
    'editorOverviewRuler.border': '#00000000',
    'diffEditor.unchangedRegionBackground': '#f3f4f7',
    'focusBorder': '#2554c780',
    'scrollbarSlider.background': '#8a91a033',
    'scrollbarSlider.hoverBackground': '#8a91a055',
  },
})

monaco.editor.defineTheme('revisar-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [],
  colors: {
    'editor.background': '#181b20',
    'editorGutter.background': '#181b20',
    'editorLineNumber.foreground': '#535a66',
    'editorLineNumber.activeForeground': '#d9dde4',
    'editor.lineHighlightBackground': '#1f232a',
    'editor.lineHighlightBorder': '#00000000',
    'editorOverviewRuler.border': '#00000000',
    'diffEditor.unchangedRegionBackground': '#1d2026',
    'focusBorder': '#7c9cff80',
    'scrollbarSlider.background': '#8a91a02a',
    'scrollbarSlider.hoverBackground': '#8a91a048',
  },
})

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)')

export const currentTheme = () => (darkQuery().matches ? 'revisar-dark' : 'revisar-light')

export const followColorScheme = () => {
  const query = darkQuery()
  const apply = () => monaco.editor.setTheme(query.matches ? 'revisar-dark' : 'revisar-light')
  apply()
  query.addEventListener('change', apply)

  return () => query.removeEventListener('change', apply)
}

const known = new Set(monaco.languages.getLanguages().map(language => language.id))

export const languageOrPlain = (language: string) => (known.has(language) ? language : 'plaintext')

export const EDITOR_FONT =
  '"JetBrainsMono Nerd Font", "JetBrains Mono", "CaskaydiaMono Nerd Font", "Cascadia Code", "Iosevka", ui-monospace, monospace'

export { monaco }
