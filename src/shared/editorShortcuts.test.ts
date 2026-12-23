import { describe, expect, it } from 'vitest'
import {
  canvasTabId,
  closeEditorTab,
  cycleEditorTab,
  editorTabIds,
  matchShortcut,
  moveTab,
  rememberActive,
  tabAfterClose,
  type ShortcutInput
} from './editorShortcuts'

function key(patch: Partial<ShortcutInput>): ShortcutInput {
  return { key: '', code: '', ctrl: false, meta: false, shift: false, alt: false, repeat: false, ...patch }
}

describe('editor shortcuts', () => {
  it('matches the tree, canvas, tab, and play keys', () => {
    expect(matchShortcut(key({ code: 'F2' }))).toBe('rename')
    expect(matchShortcut(key({ code: 'Enter' }))).toBe('open')
    expect(matchShortcut(key({ code: 'Delete' }))).toBe('delete')
    expect(matchShortcut(key({ code: 'Backspace' }))).toBe('backspace')
    expect(matchShortcut(key({ code: 'ArrowUp', shift: true }))).toBe('up')
    expect(matchShortcut(key({ code: 'ArrowLeft' }))).toBe('left')
    expect(matchShortcut(key({ code: 'KeyD', ctrl: true }))).toBe('duplicate')
    expect(matchShortcut(key({ code: 'KeyD', meta: true }))).toBe('duplicate')
    expect(matchShortcut(key({ code: 'BracketLeft', ctrl: true }))).toBe('backward')
    expect(matchShortcut(key({ code: 'BracketRight', meta: true }))).toBe('forward')
    expect(matchShortcut(key({ code: 'Escape' }))).toBe('clear')
    expect(matchShortcut(key({ code: 'F5' }))).toBe('play')
    expect(matchShortcut(key({ code: 'F5', shift: true }))).toBe('stop')
    expect(matchShortcut(key({ code: 'KeyW', ctrl: true }))).toBe('close-tab')
    expect(matchShortcut(key({ code: 'Tab', meta: true }))).toBe('next-tab')
    expect(matchShortcut(key({ code: 'Tab', ctrl: true, shift: true }))).toBe('previous-tab')
    expect(matchShortcut(key({ code: 'Digit0', ctrl: true }))).toBe('fit')
    expect(matchShortcut(key({ code: 'Numpad1', meta: true }))).toBe('actual')
  })

  it('ignores a modified or repeating key that is not that shortcut', () => {
    expect(matchShortcut(key({ code: 'F2', ctrl: true }))).toBeNull()
    expect(matchShortcut(key({ code: 'KeyD', ctrl: true, shift: true }))).toBeNull()
    expect(matchShortcut(key({ code: 'F5', alt: true }))).toBeNull()
    expect(matchShortcut(key({ code: 'F5', repeat: true }))).toBeNull()
    expect(matchShortcut(key({ code: 'ArrowDown', repeat: true }))).toBe('down')
    expect(matchShortcut(key({ code: 'Tab', ctrl: true, repeat: true }))).toBe('next-tab')
    expect(matchShortcut(key({ code: 'KeyB', ctrl: true }))).toBeNull()
  })

  it('lists tabs in strip order and cycles past the ends', () => {
    const tabs = editorTabIds({
      openMenuIds: ['menu'],
      openCompositeIds: [],
      openSceneIds: ['scene'],
      openCollectionIds: [],
      openBookIds: [], openSpriteIds: [],
      openScriptTabs: ['asset:script']
    })
    expect(tabs).toEqual(['game', 'editor', 'menu:menu', 'scene:scene', 'script:asset:script'])
    expect(cycleEditorTab(tabs, 'editor', 1)).toBe('menu:menu')
    expect(cycleEditorTab(tabs, 'script:asset:script', 1)).toBe('game')
    expect(cycleEditorTab(tabs, 'game', -1)).toBe('script:asset:script')
    expect(cycleEditorTab(tabs, 'page:missing', 1)).toBe('game')
  })

  it('keeps a saved tab order and falls back to open order', () => {
    const tabs = editorTabIds({
      openMenuIds: ['menu'],
      openCompositeIds: [],
      openSceneIds: ['scene'],
      openCollectionIds: [],
      openBookIds: [], openSpriteIds: [],
      openScriptTabs: ['asset:script'],
      tabOrder: ['script:asset:script', 'menu:menu']
    })
    expect(tabs).toEqual(['game', 'editor', 'script:asset:script', 'menu:menu', 'scene:scene'])
  })

  it('returns to the tab that was open before the one being closed', () => {
    const before = ['game', 'editor', 'menu:room', 'script:asset:hello']
    const history = rememberActive(rememberActive([], 'game', 'menu:room'), 'menu:room', 'script:asset:hello')
    expect(tabAfterClose(before, history, ['script:asset:hello'])).toEqual({ active: 'menu:room', history: ['game'] })
    expect(moveTab(['menu:room', 'script:asset:hello', 'scene:town'], 'menu:room', 'scene:town')).toEqual([
      'script:asset:hello',
      'scene:town',
      'menu:room'
    ])
  })

  it('closes a tab that has a close button', () => {
    expect(closeEditorTab('game')).toBeNull()
    expect(closeEditorTab('editor')).toBeNull()
    expect(closeEditorTab('menu:room')).toEqual({ kind: 'menu', id: 'room' })
    expect(closeEditorTab('composite:pack')).toEqual({ kind: 'composite', id: 'pack' })
    expect(closeEditorTab('scene:town')).toEqual({ kind: 'scene', id: 'town' })
    expect(closeEditorTab('collection:items')).toEqual({ kind: 'collection', id: 'items' })
    expect(closeEditorTab('book:journal')).toEqual({ kind: 'book', id: 'journal' })
    expect(closeEditorTab('script:asset:hello')).toEqual({ kind: 'script', key: 'asset:hello' })
    expect(closeEditorTab('page:book/page')).toEqual({ kind: 'page', key: 'book/page' })
    expect(canvasTabId('scene:town')).toBe('town')
    expect(canvasTabId('game')).toBeNull()
  })
})
