import { nextTick } from 'vue'
import {
  BROWSER_SHORTCUTS,
  canvasTabId,
  closeEditorTab,
  cycleEditorTab,
  editorTabIds,
  matchShortcut,
  runsWhileTyping,
  type ShortcutInput,
  type ShortcutName
} from '@shared/editorShortcuts'
import { frameLocksAxis } from '@shared/frameLayout'
import { isTypingTarget } from '@shared/keys'
import { isCanvas, type TreeNode } from '@shared/types'
import { treeArrow, type TreeArrowKey } from '@shared/tree'
import { enclosingFrame, findComponent } from '@shared/zField'
import { usePlayStore } from '@/stores/play'
import { useProjectStore } from '@/stores/project'
import { useSessionStore } from '@/stores/session'

type CanvasActions = {
  fit: () => void
  actual: () => void
}

const ARROW_KEYS: Record<'up' | 'down' | 'left' | 'right', TreeArrowKey> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight'
}

let treeActive = false
let askTreeDelete: (path: string) => void = () => undefined
let canvasActions: CanvasActions | null = null
const dismissers = new Set<() => void>()
let forwarded: { name: ShortcutName; at: number } | null = null
let tabBeforePlay: string | null = null

export function registerTreeDelete(handler: (path: string) => void): () => void {
  askTreeDelete = handler
  return () => {
    if (askTreeDelete === handler) askTreeDelete = () => undefined
  }
}

export function registerDismiss(handler: () => void): () => void {
  dismissers.add(handler)
  return () => dismissers.delete(handler)
}

export function registerCanvas(actions: CanvasActions): () => void {
  canvasActions = actions
  return () => {
    if (canvasActions === actions) canvasActions = null
  }
}

function typingTarget(target: EventTarget | null): boolean {
  if (isTypingTarget(target)) return true
  return target instanceof Element && target.closest('.monaco-editor, .script-editor, .page-input') !== null
}

function dialogOpen(): boolean {
  return document.querySelector('.modal-backdrop, .recent-menu') !== null
}

function nudgeStep(shift: boolean, grid: number): number {
  if (!shift) return 1
  const size = Math.round(grid)
  return size > 0 ? size : 1
}

function nudgeBy(name: ShortcutName, step: number): { x: number; y: number } | null {
  if (name === 'left') return { x: -step, y: 0 }
  if (name === 'right') return { x: step, y: 0 }
  if (name === 'up') return { x: 0, y: -step }
  if (name === 'down') return { x: 0, y: step }
  return null
}

function arrowOf(command: ShortcutName): TreeArrowKey | null {
  if (command === 'up' || command === 'down' || command === 'left' || command === 'right') return ARROW_KEYS[command]
  return null
}

function revealTreeRow(path: string): void {
  void nextTick(() => {
    const rows = document.querySelectorAll<HTMLElement>('.tree-fill .tree-row')
    for (const row of rows) {
      if (row.getAttribute('data-path') !== path) continue
      row.scrollIntoView({ block: 'nearest' })
      return
    }
  })
}

function run(input: ShortcutInput, event: KeyboardEvent | null): void {
  if (event?.isComposing) return
  const command = matchShortcut(input)
  if (!command) return
  const project = useProjectStore()
  const session = useSessionStore()
  if (!project.isOpen) return
  if (dialogOpen()) return
  const typing = event ? typingTarget(event.target) : typingTarget(document.activeElement)
  if (typing && !runsWhileTyping(command)) return
  const take = (): void => {
    event?.preventDefault()
    event?.stopPropagation()
    if (!document.querySelector('.context-menu')) return
    for (const dismiss of dismissers) dismiss()
  }
  if (treeActive && (command === 'rename' || command === 'open' || command === 'delete' || command === 'duplicate' || command in ARROW_KEYS)) {
    const path = session.selectedTreePath
    const node = path ? findNode(project.tree, path) : null
    if (command === 'rename') {
      if (!node?.relativePath || session.renamingPath) return
      take()
      session.renamingPath = node.relativePath
      return
    }
    if (command === 'open') {
      if (!node) return
      take()
      if (node.kind === 'asset' && node.assetId) project.openAsset(node.assetId)
      else if (node.kind === 'folder') project.toggleExpanded(node.relativePath)
      return
    }
    if (command === 'delete') {
      if (!node?.relativePath) return
      take()
      askTreeDelete(node.relativePath)
      return
    }
    if (command === 'duplicate') {
      if (!node?.relativePath) return
      take()
      void project.duplicate(node.relativePath)
      return
    }
    const arrow = arrowOf(command)
    if (!arrow) return
    const move = treeArrow(project.tree, project.workspace.expanded, path, arrow)
    take()
    if (!move) return
    if (move.action === 'select') {
      session.selectedTreePath = move.path
      revealTreeRow(move.path)
      return
    }
    if (move.action === 'expand') project.expandFolder(move.path)
    else project.toggleExpanded(move.path)
    return
  }
  if (command === 'backspace' && treeActive) {
    take()
    return
  }
  const tab = project.workspace.activeTab
  const canvasId = canvasTabId(tab)
  if ((command === 'duplicate' || command === 'delete' || command === 'backspace' || command in ARROW_KEYS) && canvasId && !treeActive) {
    const componentId = session.selectedComponentId
    if ((command === 'delete' || command === 'backspace') && componentId) {
      take()
      project.removeComponent(canvasId, componentId)
      return
    }
    if (command === 'duplicate' && componentId) {
      take()
      project.duplicateComponent(canvasId, componentId)
      return
    }
    const asset = project.asset(canvasId)
    const component = asset && isCanvas(asset) && componentId ? findComponent(asset.components, componentId) : null
    const delta = nudgeBy(command, nudgeStep(input.shift, asset && isCanvas(asset) ? asset.gridSize : 16))
    if (delta && component && asset && isCanvas(asset)) {
      take()
      if (component.type !== 'zField') {
        const frame = enclosingFrame(asset.components, component.id)
        const lockX = frame ? frameLocksAxis(frame, 'x') : false
        const lockY = frame ? frameLocksAxis(frame, 'y') : false
        if (!lockX || !lockY) {
          project.patchComponent(canvasId, component.id, (item) => {
            if (!lockX) item.x += delta.x
            if (!lockY) item.y += delta.y
          })
        }
      }
      return
    }
  }
  if ((command === 'up' || command === 'down' || command === 'left' || command === 'right') && tab === 'editor' && !treeActive) {
    const win = project.focusedWindow
    const delta = win ? nudgeBy(command, nudgeStep(input.shift, project.workspace.editorGrid)) : null
    if (win && delta) {
      take()
      project.moveWindow(win.assetId, win.x + delta.x, win.y + delta.y)
      return
    }
  }
  if ((command === 'backward' || command === 'forward') && !treeActive && canvasId && session.selectedComponentId) {
    take()
    project.moveComponent(canvasId, session.selectedComponentId, command === 'forward' ? 1 : -1)
    return
  }
  if (command === 'clear') {
    if (document.querySelector('.tree-fill.is-dragging')) return
    if (document.querySelector('.context-menu')) {
      take()
      return
    }
    const painting = session.tilemapEdit?.startsWith(`${canvasId}/`) || session.zFieldEdit?.startsWith(`${canvasId}/`)
    if (painting) return
    if (canvasId && session.selectedComponentId && !treeActive) {
      take()
      session.selectedComponentId = null
    }
    return
  }
  if (command === 'play') {
    take()
    if (tab !== 'game') tabBeforePlay = tab
    project.setTab('game')
    usePlayStore().start(project.meta?.entryMenuId ?? null)
    return
  }
  if (command === 'stop') {
    if (tab !== 'game') return
    take()
    const tabs = editorTabIds(project.workspace)
    const next = tabBeforePlay && tabs.includes(tabBeforePlay) ? tabBeforePlay : 'editor'
    tabBeforePlay = null
    project.setTab(next)
    usePlayStore().stop()
    return
  }
  if (command === 'close-tab') {
    take()
    const target = closeEditorTab(tab)
    if (!target) return
    if (target.kind === 'menu') project.closeMenu(target.id)
    else if (target.kind === 'composite') project.closeComposite(target.id)
    else if (target.kind === 'scene') project.closeScene(target.id)
    else if (target.kind === 'collection') project.closeCollection(target.id)
    else if (target.kind === 'book') project.closeBook(target.id)
    else if (target.kind === 'sprite') project.closeSprite(target.id)
    else if (target.kind === 'script') project.closeScriptTab(target.key)
    else project.closePage(target.key)
    return
  }
  if (command === 'next-tab' || command === 'previous-tab') {
    take()
    const tabs = editorTabIds(project.workspace)
    project.setTab(cycleEditorTab(tabs, tab, command === 'next-tab' ? 1 : -1))
    return
  }
  if ((command === 'fit' || command === 'actual') && canvasActions && (canvasId || tab === 'editor')) {
    take()
    if (command === 'fit') canvasActions.fit()
    else canvasActions.actual()
  }
}

function findNode(node: TreeNode, path: string): TreeNode | null {
  if (node.relativePath === path) return node
  for (const child of node.children) {
    const found = findNode(child, path)
    if (found) return found
  }
  return null
}

function fromEvent(event: KeyboardEvent): ShortcutInput {
  return {
    key: event.key,
    code: event.code,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    shift: event.shiftKey,
    alt: event.altKey,
    repeat: event.repeat
  }
}

function onKeyDown(event: KeyboardEvent): void {
  const input = fromEvent(event)
  const command = matchShortcut(input)
  if (command && forwarded && forwarded.name === command && performance.now() - forwarded.at < 50) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  run(input, event)
}

function onForwarded(input: ShortcutInput): void {
  const command = matchShortcut(input)
  if (!command || !BROWSER_SHORTCUTS.has(command)) return
  forwarded = { name: command, at: performance.now() }
  run(input, null)
}

function onPointerDown(event: PointerEvent): void {
  const target = event.target
  if (!(target instanceof Element)) return
  if (target.closest('.context-menu, .modal, .modal-backdrop')) return
  treeActive = target.closest('.tree-fill') !== null
}

export function installShortcuts(): void {
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.peach.onEditorShortcut(onForwarded)
}

export function editorWindowFrame(windows: readonly { x: number; y: number; width: number; height: number }[]): { x: number; y: number; width: number; height: number } | null {
  if (windows.length === 0) return null
  const x = Math.min(...windows.map((item) => item.x))
  const y = Math.min(...windows.map((item) => item.y))
  const right = Math.max(...windows.map((item) => item.x + item.width))
  const bottom = Math.max(...windows.map((item) => item.y + item.height))
  return { x, y, width: right - x, height: bottom - y }
}

