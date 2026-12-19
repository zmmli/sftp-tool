import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap
} from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { cpp } from '@codemirror/lang-cpp'
import { css } from '@codemirror/lang-css'
import { go } from '@codemirror/lang-go'
import { html } from '@codemirror/lang-html'
import { java } from '@codemirror/lang-java'
import { javascript } from '@codemirror/lang-javascript'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { php } from '@codemirror/lang-php'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import { sql } from '@codemirror/lang-sql'
import { xml } from '@codemirror/lang-xml'
import { yaml } from '@codemirror/lang-yaml'
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting
} from '@codemirror/language'
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap
} from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
  rectangularSelection
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

export interface CursorPosition {
  line: number
  col: number
  selectedChars: number
}

export interface SublimeEditorHandle {
  focus: () => void
  getSelection: () => { start: number; end: number; text: string }
  replaceRange: (
    from: number,
    to: number,
    insert: string,
    selStart?: number,
    selEnd?: number
  ) => void
  insertAtCursor: (snippet: string) => void
  openSearch: () => void
  setScrollRatio: (ratio: number) => void
}

export type MarkdownShortcutAction =
  | 'bold'
  | 'italic'
  | 'code'
  | 'link'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'

interface SublimeCodeEditorProps {
  value: string
  filePath: string
  dark: boolean
  wordWrap: boolean
  isMarkdown?: boolean
  placeholderText?: string
  onChange: (nextValue: string) => void
  onSave?: () => void
  onCursorChange?: (pos: CursorPosition) => void
  onScrollRatio?: (ratio: number) => void
  onPasteImage?: (items: Array<{ blob: Blob; name?: string; mimeType?: string }>) => void
  onMarkdownShortcut?: (action: MarkdownShortcutAction) => void
}

// Authentic Sublime Text Monokai Dark Theme
const sublimeMonokaiTheme = EditorView.theme(
  {
    '&': {
      color: '#f8f8f2',
      backgroundColor: '#272822'
    },
    '.cm-content': {
      caretColor: '#f8f8f0',
      padding: '12px 0'
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#f8f8f0',
      borderLeftWidth: '2px'
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      {
        backgroundColor: '#49483e'
      },
    '.cm-panels': {
      backgroundColor: '#1e1f1c',
      color: '#f8f8f2',
      borderBottom: '1px solid #3e3d32'
    },
    '.cm-panels.cm-panels-top': {
      borderBottom: '1px solid #3e3d32'
    },
    '.cm-panels.cm-panels-bottom': {
      borderTop: '1px solid #3e3d32'
    },
    '.cm-searchMatch': {
      backgroundColor: '#ffe79244',
      outline: '1px solid #ffe792aa'
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: '#a6e22e44'
    },
    '.cm-activeLine': {
      backgroundColor: '#3e3d3288'
    },
    '.cm-selectionMatch': {
      backgroundColor: '#75715e55',
      outline: '1px solid #a6a28c55'
    },
    '&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket': {
      backgroundColor: '#565548',
      outline: '1px solid #f8f8f266'
    },
    '.cm-gutters': {
      backgroundColor: '#22231e',
      color: '#90908a',
      borderRight: '1px solid #36372f',
      paddingRight: '4px'
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#3e3d3288',
      color: '#f8f8f2'
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#3e3d32',
      border: '1px solid #75715e',
      color: '#e6db74',
      borderRadius: '4px',
      padding: '0 4px'
    },
    '.cm-tooltip': {
      border: '1px solid #49483e',
      backgroundColor: '#1e1f1c',
      color: '#f8f8f2'
    },
    '.cm-tooltip-autocomplete': {
      '& > ul > li[aria-selected]': {
        backgroundColor: '#49483e',
        color: '#a6e22e'
      }
    },
    '.cm-textfield': {
      backgroundColor: '#272822',
      color: '#f8f8f2',
      border: '1px solid #49483e',
      borderRadius: '6px',
      padding: '2px 8px'
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: '#3e3d32',
      color: '#f8f8f2',
      border: '1px solid #57564a',
      borderRadius: '6px'
    }
  },
  { dark: true }
)

const sublimeMonokaiHighlight = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#75715e', fontStyle: 'italic' },
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword, t.definitionKeyword], color: '#f92672' },
  { tag: [t.operator, t.derefOperator], color: '#f92672' },
  { tag: [t.tagName, t.deleted], color: '#f92672' },
  { tag: [t.string, t.special(t.string), t.inserted], color: '#e6db74' },
  { tag: [t.number, t.bool, t.null, t.atom, t.escape, t.regexp], color: '#ae81ff' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)], color: '#a6e22e' },
  { tag: [t.attributeName, t.labelName, t.macroName], color: '#a6e22e' },
  { tag: [t.typeName, t.className, t.standard(t.variableName), t.namespace], color: '#66d9ef', fontStyle: 'italic' },
  { tag: [t.propertyName, t.special(t.variableName)], color: '#66d9ef' },
  { tag: [t.variableName], color: '#f8f8f2' },
  { tag: [t.self, t.meta], color: '#fd971f' },
  { tag: [t.heading, t.strong], color: '#a6e22e', fontWeight: 'bold' },
  { tag: [t.emphasis], color: '#e6db74', fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#66d9ef', textDecoration: 'underline' },
  { tag: [t.monospace], color: '#e6db74' },
  { tag: [t.invalid], color: '#ffffff', backgroundColor: '#f92672' }
])

// Clean Sublime-inspired Light Theme (Breakers / Celeste Light)
const sublimeLightTheme = EditorView.theme(
  {
    '&': {
      color: '#24292f',
      backgroundColor: '#fcfcfd'
    },
    '.cm-content': {
      caretColor: '#007aff',
      padding: '12px 0'
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: '#007aff',
      borderLeftWidth: '2px'
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      {
        backgroundColor: '#cce2ff'
      },
    '.cm-panels': {
      backgroundColor: '#f4f5f8',
      color: '#1c1c1e',
      borderBottom: '1px solid #e2e4ea'
    },
    '.cm-activeLine': {
      backgroundColor: '#eef4ff88'
    },
    '.cm-selectionMatch': {
      backgroundColor: '#fde68a77'
    },
    '.cm-gutters': {
      backgroundColor: '#f5f6f9',
      color: '#8e8e93',
      borderRight: '1px solid #e5e7ec',
      paddingRight: '4px'
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#e8effc',
      color: '#1c1c1e'
    },
    '.cm-textfield': {
      backgroundColor: '#ffffff',
      color: '#1c1c1e',
      border: '1px solid #d1d5db',
      borderRadius: '6px',
      padding: '2px 8px'
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: '#ffffff',
      color: '#1c1c1e',
      border: '1px solid #d1d5db',
      borderRadius: '6px'
    }
  },
  { dark: false }
)

const sublimeLightHighlight = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: '#6e7781', fontStyle: 'italic' },
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.moduleKeyword, t.definitionKeyword], color: '#cf222e', fontWeight: '500' },
  { tag: [t.tagName, t.deleted], color: '#c2255c' },
  { tag: [t.string, t.special(t.string), t.inserted], color: '#0a7b3e' },
  { tag: [t.number, t.bool, t.null, t.atom, t.escape], color: '#7c3aed' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.variableName)], color: '#1d63b8' },
  { tag: [t.typeName, t.className, t.standard(t.variableName)], color: '#0e7490' },
  { tag: [t.attributeName, t.propertyName], color: '#b45309' },
  { tag: [t.heading, t.strong], color: '#1d63b8', fontWeight: 'bold' },
  { tag: [t.emphasis], color: '#9a3412', fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#007aff', textDecoration: 'underline' },
  { tag: [t.monospace], color: '#be185d' }
])

function resolveLanguageExtension(filePath: string): Extension {
  const lower = filePath.toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''

  switch (ext) {
    case 'ts':
    case 'mts':
    case 'cts':
      return javascript({ typescript: true })
    case 'tsx':
      return javascript({ typescript: true, jsx: true })
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript()
    case 'jsx':
      return javascript({ jsx: true })
    case 'md':
    case 'markdown':
      return markdown()
    case 'json':
    case 'jsonc':
      return json()
    case 'html':
    case 'htm':
    case 'vue':
    case 'svelte':
      return html()
    case 'css':
    case 'scss':
    case 'sass':
    case 'less':
      return css()
    case 'py':
    case 'pyw':
      return python()
    case 'sql':
      return sql()
    case 'xml':
    case 'svg':
      return xml()
    case 'yml':
    case 'yaml':
      return yaml()
    case 'c':
    case 'h':
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'hpp':
      return cpp()
    case 'java':
    case 'kt':
    case 'kts':
      return java()
    case 'php':
      return php()
    case 'rs':
      return rust()
    case 'go':
      return go()
    default:
      return []
  }
}

export const SublimeCodeEditor = forwardRef<SublimeEditorHandle, SublimeCodeEditorProps>(
  function SublimeCodeEditor(
    {
      value,
      filePath,
      dark,
      wordWrap,
      isMarkdown = false,
      placeholderText,
      onChange,
      onSave,
      onCursorChange,
      onScrollRatio,
      onPasteImage,
      onMarkdownShortcut
    },
    ref
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null)
    const viewRef = useRef<EditorView | null>(null)

    const themeCompRef = useRef(new Compartment())
    const langCompRef = useRef(new Compartment())
    const wrapCompRef = useRef(new Compartment())
    const placeholderCompRef = useRef(new Compartment())

    // Keep latest callbacks in refs so CodeMirror listeners never go stale
    const callbacksRef = useRef({
      onChange,
      onSave,
      onCursorChange,
      onScrollRatio,
      onPasteImage,
      onMarkdownShortcut,
      isMarkdown
    })
    callbacksRef.current = {
      onChange,
      onSave,
      onCursorChange,
      onScrollRatio,
      onPasteImage,
      onMarkdownShortcut,
      isMarkdown
    }

    const suppressChangeRef = useRef(false)

    useEffect(() => {
      const host = hostRef.current
      if (!host) return

      const customKeymap = keymap.of([
        {
          key: 'Mod-s',
          preventDefault: true,
          run: () => {
            callbacksRef.current.onSave?.()
            return true
          }
        },
        {
          key: 'Mod-b',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('bold')
            return true
          }
        },
        {
          key: 'Mod-i',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('italic')
            return true
          }
        },
        {
          key: 'Mod-e',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('code')
            return true
          }
        },
        {
          key: 'Mod-k',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('link')
            return true
          }
        },
        {
          key: 'Mod-1',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('h1')
            return true
          }
        },
        {
          key: 'Mod-2',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('h2')
            return true
          }
        },
        {
          key: 'Mod-3',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('h3')
            return true
          }
        },
        {
          key: 'Mod-4',
          run: () => {
            if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onMarkdownShortcut) return false
            callbacksRef.current.onMarkdownShortcut('h4')
            return true
          }
        }
      ])

      const pasteDomHandler = EditorView.domEventHandlers({
        paste: (event) => {
          if (!callbacksRef.current.isMarkdown || !callbacksRef.current.onPasteImage) {
            return false
          }
          const dt = event.clipboardData
          if (!dt) return false
          const items = Array.from(dt.items ?? [])
          const imageItems: Array<{ blob: Blob; name?: string; mimeType?: string }> = []
          for (const item of items) {
            if (item.kind === 'file' && item.type.startsWith('image/')) {
              const file = item.getAsFile()
              if (file) {
                imageItems.push({ blob: file, name: file.name, mimeType: file.type })
              }
            }
          }
          if (imageItems.length === 0 && dt.files?.length) {
            for (const file of Array.from(dt.files)) {
              if (
                file.type.startsWith('image/') ||
                /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(file.name)
              ) {
                imageItems.push({ blob: file, name: file.name, mimeType: file.type })
              }
            }
          }
          if (imageItems.length > 0) {
            event.preventDefault()
            callbacksRef.current.onPasteImage(imageItems)
            return true
          }
          return false
        }
      })

      const state = EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          indentOnInput(),
          indentUnit.of('  '),
          syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          rectangularSelection(),
          crosshairCursor(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          search({ top: true }),
          customKeymap,
          keymap.of([
            indentWithTab,
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...completionKeymap
          ]),
          themeCompRef.current.of(
            dark
              ? [sublimeMonokaiTheme, syntaxHighlighting(sublimeMonokaiHighlight)]
              : [sublimeLightTheme, syntaxHighlighting(sublimeLightHighlight)]
          ),
          langCompRef.current.of(resolveLanguageExtension(filePath)),
          wrapCompRef.current.of(wordWrap ? EditorView.lineWrapping : []),
          placeholderCompRef.current.of(placeholderText ? cmPlaceholder(placeholderText) : []),
          pasteDomHandler,
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !suppressChangeRef.current) {
              callbacksRef.current.onChange(update.state.doc.toString())
            }
            if (update.selectionSet || update.docChanged) {
              const sel = update.state.selection.main
              const lineObj = update.state.doc.lineAt(sel.head)
              callbacksRef.current.onCursorChange?.({
                line: lineObj.number,
                col: sel.head - lineObj.from + 1,
                selectedChars: Math.abs(sel.to - sel.from)
              })
            }
          })
        ]
      })

      const view = new EditorView({ state, parent: host })
      viewRef.current = view

      const onScroll = () => {
        const scroller = view.scrollDOM
        const max = scroller.scrollHeight - scroller.clientHeight
        if (max > 0) {
          callbacksRef.current.onScrollRatio?.(scroller.scrollTop / max)
        }
      }
      view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })

      return () => {
        view.scrollDOM.removeEventListener('scroll', onScroll)
        view.destroy()
        viewRef.current = null
      }
      // Re-create editor only on mount; dynamic updates flow through compartments/effects
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Sync external value changes (e.g. switching files or loading content)
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      const current = view.state.doc.toString()
      if (current === value) return
      suppressChangeRef.current = true
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value }
      })
      suppressChangeRef.current = false
    }, [value])

    // Dynamic theme update
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      view.dispatch({
        effects: themeCompRef.current.reconfigure(
          dark
            ? [sublimeMonokaiTheme, syntaxHighlighting(sublimeMonokaiHighlight)]
            : [sublimeLightTheme, syntaxHighlighting(sublimeLightHighlight)]
        )
      })
    }, [dark])

    // Dynamic language update
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      view.dispatch({
        effects: langCompRef.current.reconfigure(resolveLanguageExtension(filePath))
      })
    }, [filePath])

    // Dynamic word-wrap update
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      view.dispatch({
        effects: wrapCompRef.current.reconfigure(wordWrap ? EditorView.lineWrapping : [])
      })
    }, [wordWrap])

    // Dynamic placeholder update
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      view.dispatch({
        effects: placeholderCompRef.current.reconfigure(
          placeholderText ? cmPlaceholder(placeholderText) : []
        )
      })
    }, [placeholderText])

    useImperativeHandle(
      ref,
      () => ({
        focus: () => {
          viewRef.current?.focus()
        },
        getSelection: () => {
          const view = viewRef.current
          if (!view) return { start: 0, end: 0, text: '' }
          const sel = view.state.selection.main
          return {
            start: sel.from,
            end: sel.to,
            text: view.state.sliceDoc(sel.from, sel.to)
          }
        },
        replaceRange: (from, to, insert, selStart, selEnd) => {
          const view = viewRef.current
          if (!view) return
          const anchor = selStart ?? from + insert.length
          const head = selEnd ?? anchor
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor, head },
            scrollIntoView: true
          })
          view.focus()
        },
        insertAtCursor: (snippet) => {
          const view = viewRef.current
          if (!view) return
          const sel = view.state.selection.main
          const nextPos = sel.from + snippet.length
          view.dispatch({
            changes: { from: sel.from, to: sel.to, insert: snippet },
            selection: { anchor: nextPos, head: nextPos },
            scrollIntoView: true
          })
          view.focus()
        },
        openSearch: () => {
          const view = viewRef.current
          if (!view) return
          openSearchPanel(view)
          view.focus()
        },
        setScrollRatio: (ratio) => {
          const view = viewRef.current
          if (!view) return
          const scroller = view.scrollDOM
          const max = scroller.scrollHeight - scroller.clientHeight
          if (max > 0) {
            scroller.scrollTop = ratio * max
          }
        }
      }),
      []
    )

    return <div ref={hostRef} className="sublime-cm-host flex-1 min-h-0 w-full overflow-hidden" />
  }
)
