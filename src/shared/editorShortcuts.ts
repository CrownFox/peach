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
  openSpriteIds: readonly string[]
  openScriptTabs: readonly string[]
  tabOrder?: readonly string[]
}

export type TabClose =
  | { kind: 'menu'; id: string }
  | { kind: 'composite'; id: string }
  | { kind: 'scene'; id: string }
  | { kind: 'collection'; id: string }
  | { kind: 'book'; id: string }
  | { kind: 'sprite'; id: string }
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

export function openTabIds(lists: TabLists): string[] {
  return [
    ...lists.openMenuIds.map((id) => `menu:${id}`),
    ...lists.openCompositeIds.map((id) => `composite:${id}`),
    ...lists.openSceneIds.map((id) => `scene:${id}`),
    ...lists.openCollectionIds.map((id) => `collection:${id}`),
    ...lists.openBookIds.map((id) => `book:${id}`),
    ...lists.openSpriteIds.map((id) => `sprite:${id}`),
    ...lists.openScriptTabs.map((key) => `script:${key}`)
  ]
}

export function editorTabIds(lists: TabLists): string[] {
  const open = openTabIds(lists)
  const available = new Set(open)
  const ordered = (lists.tabOrder ?? []).filter((id) => available.has(id))
  const rest = open.filter((id) => !ordered.includes(id))
  return ['game', 'editor', ...ordered, ...rest]
}

export function withTabOpened(order: readonly string[], tab: string): string[] {
  return order.includes(tab) ? [...order] : [...order, tab]
}

export function withoutTabs(order: readonly string[], closed: readonly string[]): string[] {
  const drop = new Set(closed)
  return order.filter((id) => !drop.has(id))
}

export function moveTab(order: readonly string[], fromId: string, toId: string): string[] {
  const from = order.indexOf(fromId)
  const to = order.indexOf(toId)
  if (from < 0 || to < 0 || from === to) return [...order]
  const next = [...order]
  const [moved] = next.splice(from, 1)
  if (!moved) return [...order]
  next.splice(to, 0, moved)
  return next
}

export function rememberActive(history: readonly string[], previous: string, next: string): string[] {
  if (!previous || previous === next) return [...history]
  const stack = history.filter((tab) => tab !== previous && tab !== next)
  stack.push(previous)
  return stack.slice(-40)
}

export function tabAfterClose(before: readonly string[], history: readonly string[], closed: readonly string[]): { active: string; history: string[] } {
  const drop = new Set(closed)
  const after = before.filter((tab) => !drop.has(tab))
  const open = new Set(after)
  const remaining = history.filter((tab) => open.has(tab))
  const active = remaining.at(-1)
  if (active) return { active, history: remaining.filter((tab) => tab !== active) }
  const index = before.findIndex((tab) => drop.has(tab))
  const neighbor = after[Math.max(0, index - 1)] ?? 'editor'
  return { active: neighbor, history: [] }
}

export function reconcileTabs(workspace: TabLists & { tabOrder: string[]; tabHistory: string[]; activeTab: string; openPageTabs: readonly string[] }): void {
  const open = openTabIds(workspace)
  const available = new Set(open)
  const kept = workspace.tabOrder.filter((id) => available.has(id))
  workspace.tabOrder = [...kept, ...open.filter((id) => !kept.includes(id))]
  const page = workspace.activeTab.startsWith('page:') ? workspace.activeTab.slice('page:'.length) : ''
  const alive =
    workspace.activeTab === 'game' ||
    workspace.activeTab === 'editor' ||
    available.has(workspace.activeTab) ||
    (page !== '' && workspace.openPageTabs.includes(page))
  const pageOpen = (tab: string): boolean => tab.startsWith('page:') && workspace.openPageTabs.includes(tab.slice('page:'.length))
  workspace.tabHistory = workspace.tabHistory.filter((tab) => tab === 'game' || tab === 'editor' || available.has(tab) || pageOpen(tab))
  if (alive) return
  const next = tabAfterClose(['game', 'editor', ...workspace.tabOrder, workspace.activeTab], workspace.tabHistory, [workspace.activeTab])
  workspace.activeTab = next.active
  workspace.tabHistory = next.history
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
  const sprite = id('sprite:')
  if (sprite) return { kind: 'sprite', id: sprite }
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
