import { describe, expect, it } from 'vitest'
import { scriptFunctions, scriptSuggestions, type ScriptHints } from './scriptSuggest'

const menu: ScriptHints = {
  self: 'menu',
  handles: [
    { name: 'play', type: 'button' },
    { name: 'portrait', type: 'image' }
  ]
}

const button: ScriptHints = { self: 'button', handles: menu.handles }

describe('script suggestions', () => {
  it('suggests the game API at the start of a line', () => {
    const labels = scriptSuggestions('', menu).map((item) => item.label)
    expect(labels).toContain('game')
    expect(labels).toContain('self')
    expect(labels).toContain('onInteract')
    expect(labels).toContain('string')
    expect(scriptSuggestions('', { ...menu, globals: ['greet', 'onLoad'] }).map((item) => item.label)).toContain('greet')
    expect(scriptSuggestions('', { ...menu, globals: ['greet', 'onLoad'] }).filter((item) => item.label === 'onLoad')).toHaveLength(1)
  })

  it('suggests menu handles and then that component’s fields', () => {
    expect(scriptSuggestions('game.currentMenu.', menu).map((item) => item.label)).toEqual([
      'play', 'portrait', 'type', 'name', 'width', 'height', 'collisionAt', 'getMousePosition', 'onLoad', 'onUpdate', 'onMouseDown', 'onMouseUp', 'onMouseEnter', 'onMouseLeave', 'new'
    ])
    const play = scriptSuggestions('game.currentMenu.play.', button).map((item) => item.label)
    expect(play).toContain('text')
    expect(play).toContain('enabled')
    expect(play).toContain('width')
    expect(play).not.toContain('image')
    expect(scriptSuggestions('game.currentMenu.portrait.', menu).map((item) => item.label)).toEqual([
      'image', 'click', 'onInteract', 'type', 'name', 'x', 'y', 'width', 'height', 'visible', 'color', 'enabled', 'z', 'onLoad', 'onMouseDown', 'onMouseUp', 'onMouseEnter', 'onMouseLeave', 'remove', 'setPosition'
    ])
  })

  it('suggests value on a text component and not a click', () => {
    const text: ScriptHints = { self: 'text', handles: [] }
    expect(scriptSuggestions('self.', text).map((item) => item.label)).toEqual([
      'value', 'panel', 'onChange', 'type', 'name', 'x', 'y', 'width', 'height', 'visible', 'color', 'enabled', 'z', 'onLoad', 'onMouseDown', 'onMouseUp', 'onMouseEnter', 'onMouseLeave', 'remove', 'setPosition'
    ])
    expect(scriptSuggestions('self:', text).map((item) => item.label)).toEqual(['remove', 'setPosition'])
  })

  it('suggests self from the script’s point of view', () => {
    expect(scriptSuggestions('self.', menu).map((item) => item.label)).toEqual([
      'play', 'portrait', 'type', 'name', 'width', 'height', 'collisionAt', 'getMousePosition', 'onLoad', 'onUpdate', 'onMouseDown', 'onMouseUp', 'onMouseEnter', 'onMouseLeave', 'new'
    ])
    expect(scriptSuggestions('self.', button).map((item) => item.label)).toContain('defaultImage')
    expect(scriptSuggestions('self.', button).map((item) => item.label)).toContain('x')
    expect(scriptSuggestions('self:', button).map((item) => item.label)).toEqual(['click', 'remove', 'setPosition'])
    expect(scriptSuggestions('self:', menu).map((item) => item.label)).toEqual(['collisionAt', 'getMousePosition'])
  })

  it('suggests openMenu as a call and string library functions', () => {
    const openMenu = scriptSuggestions('game.', menu).find((item) => item.label === 'openMenu')
    const loadCollection = scriptSuggestions('game.', menu).find((item) => item.label === 'loadCollection')
    const loadBook = scriptSuggestions('game.', menu).find((item) => item.label === 'loadBook')
    expect(openMenu?.insertText).toBe('openMenu("${1}")')
    expect(loadCollection?.insertText).toBe('loadCollection("${1}")')
    expect(loadBook?.insertText).toBe('loadBook("${1}")')
    const loadPage = scriptSuggestions('game.', menu).find((item) => item.label === 'loadPage')
    expect(loadPage?.insertText).toBe('loadPage(${1:viewer}, ${2:bookPage})')
    const openModal = scriptSuggestions('game.', menu).find((item) => item.label === 'openModal')
    expect(openModal?.insertText).toBe('openModal("${1}")')
    const closeModal = scriptSuggestions('game.', menu).find((item) => item.label === 'closeModal')
    expect(closeModal?.insertText).toBe('closeModal(game.currentModal)')
    const registerKey = scriptSuggestions('game.', menu).find((item) => item.label === 'registerKey')
    expect(registerKey?.insertText).toBe('registerKey(${1:BTN_A}, "${2:down}", ${3:onKey})')
    const saveSlot = scriptSuggestions('game.', menu).find((item) => item.label === 'saveSlot')
    expect(saveSlot?.insertText).toBe('saveSlot(${1:1})')
    expect(scriptSuggestions('', menu).map((item) => item.label)).toContain('onUpdate')
    expect(scriptSuggestions('game.', menu).map((item) => item.label)).toContain('keyDown')
    expect(scriptSuggestions('game.', menu).map((item) => item.label)).toContain('importCustomSaves')
    expect(scriptSuggestions('', menu).map((item) => item.label)).toContain('BTN_SPACE')
    expect(scriptSuggestions('', menu).map((item) => item.label)).not.toContain('closeModal')
    expect(scriptSuggestions('game.currentModal.', menu).map((item) => item.label)).toEqual([
      'play', 'portrait', 'type', 'name', 'width', 'height', 'collisionAt', 'getMousePosition', 'onLoad', 'onUpdate', 'onMouseDown', 'onMouseUp', 'onMouseEnter', 'onMouseLeave', 'new'
    ])
    expect(scriptSuggestions('string.', menu).map((item) => item.label)).toContain('upper')
  })

  it('follows a component through a composite and a scene viewer', () => {
    const nested: ScriptHints = {
      self: 'menu',
      handles: [
        { name: 'card', type: 'composite', children: [{ name: 'mark', type: 'label' }] },
        { name: 'camera', type: 'sceneViewer', children: [{ name: 'hero', type: 'collider' }] }
      ]
    }
    expect(scriptSuggestions('self.card.', nested).map((item) => item.label)).toContain('mark')
    expect(scriptSuggestions('self.card.', nested).map((item) => item.label)).toContain('getMousePosition')
    expect(scriptSuggestions('self.card.mark.', nested).map((item) => item.label)).toContain('text')
    expect(scriptSuggestions('self.card:', nested).map((item) => item.label)).toEqual(['collisionAt', 'getMousePosition', 'remove', 'setPosition'])
    expect(scriptSuggestions('game.currentMenu.camera.hero:', nested).map((item) => item.label)).toEqual(['collisionWith', 'remove', 'setPosition'])
    expect(scriptSuggestions('game.currentMenu.new.', menu).map((item) => item.label)).toEqual([
      'composite', 'image', 'button', 'panel', 'scene', 'label', 'text', 'collider'
    ])
    expect(scriptSuggestions('game.currentMenu.new:', menu)).toEqual([])
    expect(scriptSuggestions('self.card.new.', nested).map((item) => item.label)).toContain('label')
    expect(scriptSuggestions('game.currentMenu.camera.new.', nested).map((item) => item.label)).toContain('composite')
    const layered: ScriptHints = { self: 'menu', handles: [{ name: 'layer', type: 'zField' }] }
    expect(scriptSuggestions('self.layer.', layered).map((item) => item.label)).toContain('new')
    expect(scriptSuggestions('self.layer.new.', layered).map((item) => item.label)).toContain('label')
    expect(scriptSuggestions('self.layer.new:', layered)).toEqual([])
    const viewer: ScriptHints = { self: 'sceneViewer', handles: [], children: [{ name: 'hero', type: 'label' }] }
    expect(scriptSuggestions('self.hero.', viewer).map((item) => item.label)).toContain('text')
  })

  it('suggests the page viewer for parent in a page script', () => {
    const page: ScriptHints = { self: 'any', handles: [], parent: 'pageViewer' }
    expect(scriptSuggestions('', page).map((item) => item.label)).toContain('parent')
    expect(scriptSuggestions('', menu).map((item) => item.label)).not.toContain('parent')
    const fields = scriptSuggestions('parent.', page).map((item) => item.label)
    expect(fields).toContain('loadPage')
    expect(fields).toContain('getInput')
    expect(fields).toContain('page')
    expect(fields).toContain('finished')
    expect(fields).toContain('scrollable')
    expect(scriptSuggestions('parent:', page).map((item) => item.label)).toContain('start')
    expect(scriptSuggestions('parent:', page).map((item) => item.label)).toContain('finish')
    const piece: ScriptHints = { ...button, parent: 'menu' }
    expect(scriptSuggestions('', piece).map((item) => item.label)).toContain('parent')
    expect(scriptSuggestions('parent.', piece).map((item) => item.label)).toContain('play')
    expect(scriptSuggestions('parent.', piece).map((item) => item.label)).toContain('onLoad')
  })

  it('stays quiet inside comments and strings', () => {
    expect(scriptSuggestions('-- game.', menu)).toEqual([])
    expect(scriptSuggestions('print("game.', menu)).toEqual([])
  })

  it('suggests properties declared at the top of the script', () => {
    const source = `---@property targetPage bookPage "Next Page"
---@property count integer "Count"
function onInteract()
end
`
    const hints: ScriptHints = { ...button, suggestProperties: true, propertySources: ['---@property caption text "Caption"\n'] }
    const labels = scriptSuggestions('', hints, source).map((item) => item.label)
    expect(labels).toContain('targetPage')
    expect(labels).toContain('count')
    expect(labels).toContain('caption')
    expect(scriptSuggestions('', button, source).map((item) => item.label)).not.toContain('targetPage')
    const page = scriptSuggestions('', hints, source).find((item) => item.label === 'targetPage')
    expect(page?.detail).toBe('Next Page. book and page')
    expect(scriptSuggestions('targetPage.', hints, source).map((item) => item.label)).toEqual(['book', 'page'])
    expect(scriptSuggestions('count.', hints, source)).toEqual([])
  })

  it('lets the open script replace a shared property and keeps a composite property', () => {
    const shared = '---@property targetPage bookPage "Shared"\n---@property caption text "Caption"\n'
    const source = '---@property targetPage string "Local"\n'
    const hints: ScriptHints = {
      self: 'button',
      handles: [],
      suggestProperties: true,
      propertySources: [shared],
      outerProperties: [{ name: 'caption', type: 'text', label: 'Outer' }, { name: 'scale', type: 'float', label: 'Scale' }]
    }
    const target = scriptSuggestions('', hints, source).find((item) => item.label === 'targetPage')
    const caption = scriptSuggestions('', hints, source).find((item) => item.label === 'caption')
    expect(target?.detail).toBe('Local. string')
    expect(caption?.detail).toBe('Caption. string')
    expect(scriptSuggestions('', hints, source).map((item) => item.label)).toContain('scale')
  })

  it('suggests a function published by a component and skips a local', () => {
    expect(scriptFunctions(`local function hidden()
end
function greet(name)
end
function foo.bar()
end
-- function nope()
end
note = function()
end
local quiet = function()
end
`)).toEqual(['greet', 'note'])
    const hints: ScriptHints = {
      self: 'menu',
      handles: [{ name: 'mark', type: 'label', functions: ['greet', 'text'] }, { name: 'card', type: 'composite', functions: ['paint'], children: [{ name: 'mark', type: 'label' }] }]
    }
    const greet = scriptSuggestions('self.mark.', hints).find((item) => item.label === 'greet')
    expect(greet?.kind).toBe('function')
    expect(greet?.insertText).toBe('greet()')
    expect(scriptSuggestions('self.mark.', hints).filter((item) => item.label === 'text')).toEqual([
      expect.objectContaining({ kind: 'field' })
    ])
    expect(scriptSuggestions('self.mark:', hints).map((item) => item.label)).not.toContain('greet')
    expect(scriptSuggestions('self.card.', hints).map((item) => item.label)).toContain('paint')
    expect(scriptSuggestions('self.card.', hints).map((item) => item.label)).toContain('mark')
  })
})
