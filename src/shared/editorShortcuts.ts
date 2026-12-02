export type ShortcutInput = {
  key: string
  code: string
  ctrl: boolean
  meta: boolean
  shift: boolean
  alt: boolean
  repeat: boolean
}

export type ShortcutName =
  | 'rename'
  | 'open'
  | 'delete'
  | 'backspace'
  | 'duplicate'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'backward'
  | 'forward'
  | 'clear'
  | 'play'
  | 'stop'
  | 'close-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'fit'
  | 'actual'

export const BROWSER_SHORTCUTS = new Set<ShortcutName>(['play', 'stop', 'close-tab', 'next-tab', 'previous-tab', 'fit', 'actual'])

const REPEATS = new Set<ShortcutName>(['up', 'down', 'left', 'right', 'next-tab', 'previous-tab'])
const WHILE_TYPING = new Set<ShortcutName>(['play', 'stop', 'close-tab', 'next-tab', 'previous-tab'])

export type TabLists = {
  openMenuIds: readonly string[]
  openCompositeIds: readonly string[]
  openSceneIds: readonly string[]
  openCollectionIds: readonly string[]
  openBookIds: readonly string[]
  openScriptTabs: readonly string[]
}

export type TabClose =
  | { kind: 'menu'; id: string }
  | { kind: 'composite'; id: string }
  | { kind: 'scene'; id: string }
  | { kind: 'collection'; id: string }
  | { kind: 'book'; id: string }
  | { kind: 'script'; key: string }
  | { kind: 'page'; key: string }

export function allowsRepeat(name: ShortcutName): boolean {
  return REPEATS.has(name)
}

export function runsWhileTyping(name: ShortcutName): boolean {
  return WHILE_TYPING.has(name)
}

export function matchShortcut(input: ShortcutInput): ShortcutName | null {
  if (input.alt) return null
  const command = input.ctrl || input.meta ? modified(input) : plain(input)
  if (!command || (input.repeat && !allowsRepeat(command))) return null
  return command
}

export function editorTabIds(lists: TabLists): string[] {
  return [
    'game',
    'editor',
    ...lists.openMenuIds.map((id) => `menu:${id}`),
    ...lists.openCompositeIds.map((id) => `composite:${id}`),
    ...lists.openSceneIds.map((id) => `scene:${id}`),
    ...lists.openCollectionIds.map((id) => `collection:${id}`),
    ...lists.openBookIds.map((id) => `book:${id}`),
    ...lists.openScriptTabs.map((key) => `script:${key}`)
  ]
}

export function cycleEditorTab(tabs: readonly string[], active: string, direction: 1 | -1): string {
  if (tabs.length === 0) return active
  const index = tabs.indexOf(active)
  const origin = index >= 0 ? index : direction === 1 ? -1 : 0
  const next = (origin + direction + tabs.length) % tabs.length
  return tabs[next] ?? active
}

export function closeEditorTab(tab: string): TabClose | null {
  const id = (prefix: string): string | null => (tab.startsWith(prefix) ? tab.slice(prefix.length) : null)
  const menu = id('menu:')
  if (menu) return { kind: 'menu', id: menu }
  const composite = id('composite:')
  if (composite) return { kind: 'composite', id: composite }
  const scene = id('scene:')
  if (scene) return { kind: 'scene', id: scene }
  const collection = id('collection:')
  if (collection) return { kind: 'collection', id: collection }
  const book = id('book:')
  if (book) return { kind: 'book', id: book }
  if (tab.startsWith('script:')) return { kind: 'script', key: tab.slice('script:'.length) }
  if (tab.startsWith('page:')) return { kind: 'page', key: tab.slice('page:'.length) }
  return null
}

export function canvasTabId(tab: string): string | null {
  for (const prefix of ['menu:', 'composite:', 'scene:']) {
    if (tab.startsWith(prefix)) return tab.slice(prefix.length)
  }
  return null
}

function plain(input: ShortcutInput): ShortcutName | null {
  if (input.ctrl || input.meta) return null
  switch (input.code) {
    case 'F2':
      return input.shift ? null : 'rename'
    case 'Enter':
    case 'NumpadEnter':
      return input.shift ? null : 'open'
    case 'Delete':
      return input.shift ? null : 'delete'
    case 'Backspace':
      return input.shift ? null : 'backspace'
    case 'Escape':
      return input.shift ? null : 'clear'
    case 'F5':
      return input.shift ? 'stop' : 'play'
    case 'ArrowUp':
      return 'up'
    case 'ArrowDown':
      return 'down'
    case 'ArrowLeft':
      return 'left'
    case 'ArrowRight':
      return 'right'
    default:
      return null
  }
}

function modified(input: ShortcutInput): ShortcutName | null {
  if (input.code === 'KeyD' && !input.shift) return 'duplicate'
  if (input.code === 'BracketLeft' && !input.shift) return 'backward'
  if (input.code === 'BracketRight' && !input.shift) return 'forward'
  if (input.code === 'KeyW' && !input.shift) return 'close-tab'
  if (input.code === 'Tab') return input.shift ? 'previous-tab' : 'next-tab'
  if ((input.code === 'Digit0' || input.code === 'Numpad0') && !input.shift) return 'fit'
  if ((input.code === 'Digit1' || input.code === 'Numpad1') && !input.shift) return 'actual'
  return null
}
