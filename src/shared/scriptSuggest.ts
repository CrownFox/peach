import type { MenuComponent } from './types'
import { KEYS } from './keys'
import { mixinInputs } from './books'
import { propertiesInScope, type ScriptProperty } from './scriptProperties'
import { canvasSurface, componentSurface, spawnSurface, type ApiEntry } from './runtime'

export type ScriptHandle = {
  name: string
  type: MenuComponent['type']
  children?: ScriptHandle[]
  functions?: string[]
}

export type ScriptHost = 'menu' | 'scene' | 'composite' | MenuComponent['type']

export type ScriptHints = {
  handles: ScriptHandle[]
  self: ScriptHost | 'any'
  hosts?: ScriptHost[]
  children?: ScriptHandle[]
  parent?: 'pageViewer' | 'menu' | 'scene' | 'composite' | 'canvas' | 'verticalFrame' | 'horizontalFrame' | 'gridFrame'
  parentHandles?: ScriptHandle[]
  suggestProperties?: boolean
  suggestInputs?: boolean
  propertySources?: string[]
  outerProperties?: ScriptProperty[]
  paths?: PathCatalog
  globals?: string[]
}

export type PathKind = 'menu' | 'button' | 'image' | 'audio' | 'panel' | 'collection' | 'book' | 'composite' | 'scene' | 'tileset' | 'sprite' | 'page'

export type PathCatalog = Record<PathKind, readonly string[]>

export type Suggestion = {
  label: string
  insertText: string
  kind: 'field' | 'function' | 'snippet' | 'keyword' | 'folder' | 'path'
  detail: string
}

const componentTypes = [
  'button', 'image', 'sprite', 'panel', 'label', 'meter', 'text', 'textarea', 'toggle', 'toggleGroup', 'slider', 'dropdown',
  'pageViewer', 'composite', 'sceneViewer', 'tile', 'tilemap', 'collider', 'zField', 'textBlock', 'verticalFrame', 'horizontalFrame', 'gridFrame'
] as const satisfies readonly MenuComponent['type'][]

const frameHosts = new Set<ScriptHost>(['verticalFrame', 'horizontalFrame', 'gridFrame'])

const libraries: Record<string, Suggestion[]> = {
  string: fields(['byte', 'char', 'find', 'format', 'gmatch', 'gsub', 'len', 'lower', 'match', 'rep', 'reverse', 'sub', 'upper']),
  math: fields(['abs', 'ceil', 'floor', 'huge', 'max', 'min', 'pi', 'random', 'randomseed', 'sqrt']),
  table: fields(['concat', 'insert', 'remove', 'sort', 'unpack']),
  utf8: fields(['char', 'codepoint', 'codes', 'len', 'offset'])
}

const globals: Suggestion[] = [
  { label: 'game', insertText: 'game', kind: 'field', detail: 'The game API' },
  { label: 'self', insertText: 'self', kind: 'field', detail: 'This menu, scene, composite, or component' },
  { label: 'print', insertText: 'print(', kind: 'function', detail: 'Write to the game console' },
  { label: 'onLoad', insertText: 'onLoad', kind: 'function', detail: 'Called when this menu, scene, composite, or component opens' },
  { label: 'onShow', insertText: 'onShow', kind: 'function', detail: 'Called when a scene or composite is shown on this visit' },
  { label: 'onUpdate', insertText: 'onUpdate', kind: 'function', detail: 'Called every frame while a menu, scene, or composite is on screen' },
  { label: 'onInteract', insertText: 'onInteract', kind: 'function', detail: 'Called when a button, image, or sprite is clicked' },
  { label: 'onFrame', insertText: 'onFrame', kind: 'function', detail: 'Called for each frame a sprite reaches' },
  { label: 'onFrameEvent', insertText: 'onFrameEvent', kind: 'function', detail: 'Called when a sprite reaches a frame that has an event' },
  { label: 'onLoop', insertText: 'onLoop', kind: 'function', detail: 'Called when a looping sprite animation starts over' },
  { label: 'onFinish', insertText: 'onFinish', kind: 'function', detail: 'Called when a sprite animation with loop off ends' },
  { label: 'onChange', insertText: 'onChange', kind: 'function', detail: 'Called when the player edits an input' },
  { label: 'onMouseDown', insertText: 'onMouseDown', kind: 'function', detail: 'Called when the pointer presses this component or canvas' },
  { label: 'onMouseUp', insertText: 'onMouseUp', kind: 'function', detail: 'Called when the pointer is released over this component or canvas' },
  { label: 'onMouseEnter', insertText: 'onMouseEnter', kind: 'function', detail: 'Called when the pointer enters this component or canvas' },
  { label: 'onMouseLeave', insertText: 'onMouseLeave', kind: 'function', detail: 'Called when the pointer leaves this component or canvas' },
  { label: 'function', insertText: 'function ${1:name}()\n\t$0\nend', kind: 'snippet', detail: 'Define a function' },
  { label: 'if', insertText: 'if ${1:condition} then\n\t$0\nend', kind: 'snippet', detail: 'If statement' },
  { label: 'for', insertText: 'for ${1:i} = ${2:1}, ${3:n} do\n\t$0\nend', kind: 'snippet', detail: 'Counted loop' },
  { label: 'while', insertText: 'while ${1:condition} do\n\t$0\nend', kind: 'snippet', detail: 'While loop' },
  { label: 'tostring', insertText: 'tostring(', kind: 'function', detail: 'Convert a value to a string' },
  { label: 'tonumber', insertText: 'tonumber(', kind: 'function', detail: 'Convert a value to a number' },
  { label: 'type', insertText: 'type(', kind: 'function', detail: 'Type name of a value' },
  { label: 'pairs', insertText: 'pairs(', kind: 'function', detail: 'Walk the keys of a table' },
  { label: 'ipairs', insertText: 'ipairs(', kind: 'function', detail: 'Walk a list in order' },
  { label: 'pcall', insertText: 'pcall(', kind: 'function', detail: 'Call a function and catch an error' },
  { label: 'error', insertText: 'error(', kind: 'function', detail: 'Raise an error' },
  { label: 'string', insertText: 'string', kind: 'field', detail: 'String library' },
  { label: 'math', insertText: 'math', kind: 'field', detail: 'Math library' },
  { label: 'table', insertText: 'table', kind: 'field', detail: 'Table library' },
  { label: 'utf8', insertText: 'utf8', kind: 'field', detail: 'UTF-8 library' },
  { label: 'nil', insertText: 'nil', kind: 'keyword', detail: 'Clear a value' },
  { label: 'true', insertText: 'true', kind: 'keyword', detail: 'Boolean' },
  { label: 'false', insertText: 'false', kind: 'keyword', detail: 'Boolean' },
  ...KEYS.map((key) => ({ label: key.name, insertText: key.name, kind: 'field' as const, detail: key.code }))
]

export function scriptFunctions(source: string): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  const add = (name: string | undefined): void => {
    if (!name || seen.has(name)) return
    seen.add(name)
    names.push(name)
  }
  for (const line of source.split(/\r?\n/)) {
    const named = /^\s*function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(line)
    if (named) {
      add(named[1])
      continue
    }
    const assigned = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*function\b/.exec(line)
    if (assigned) add(assigned[1])
  }
  return names
}

export function scriptSuggestions(beforeWord: string, hints: ScriptHints, source = ''): Suggestion[] {
  if (inComment(beforeWord) || inString(beforeWord)) return []
  const declared = hints.suggestProperties ? propertiesInScope(hints.propertySources ?? [], source, hints.outerProperties ?? []) : []
  const inputs = hints.suggestInputs
    ? mixinInputs(source).map((item) => ({ name: item.name, type: 'string' as const, label: item.name }))
    : []
  const taken = new Set(declared.map((item) => item.name))
  const properties = [...declared, ...inputs.filter((item) => !taken.has(item.name))]
  const member = memberContext(beforeWord)
  if (!member) {
    const base = hints.parent ? [...globals, parentSuggestion(hints.parent)] : globals
    return withProperties(withGlobalFunctions(base, hints.globals), properties)
  }
  return members(member, hints, properties)
}

function parentSuggestion(parent: NonNullable<ScriptHints['parent']>): Suggestion {
  const detail =
    parent === 'pageViewer'
      ? 'The page viewer'
      : parent === 'canvas'
        ? 'The menu, scene, or composite this copy sits on'
        : parent === 'menu'
          ? 'The menu this component sits on'
          : parent === 'scene'
            ? 'The scene this component sits on'
            : parent === 'verticalFrame' || parent === 'horizontalFrame' || parent === 'gridFrame'
              ? 'The frame this component sits in'
              : 'The composite this component sits on'
  return { label: 'parent', insertText: 'parent', kind: 'field', detail }
}

function members(member: { chain: string[]; colon: boolean }, hints: ScriptHints, properties: ScriptProperty[]): Suggestion[] {
  const { chain, colon } = member
  if (chain[0] === 'game' && chain[1] === 'audio' && chain.length === 2) {
    if (colon) {
      return [
        { label: 'play', insertText: 'play()', kind: 'function', detail: 'Start this player from the beginning' },
        { label: 'pause', insertText: 'pause()', kind: 'function', detail: 'Pause this player' },
        { label: 'resume', insertText: 'resume()', kind: 'function', detail: 'Continue this player' },
        { label: 'stop', insertText: 'stop()', kind: 'function', detail: 'Stop this player' },
        { label: 'fade', insertText: 'fade(${1:0}, ${2:1})', kind: 'function', detail: 'Fade volume over seconds' }
      ]
    }
    return [
      { label: 'sound', insertText: 'sound', kind: 'field', detail: 'Audio path, or nil' },
      { label: 'loop', insertText: 'loop', kind: 'field', detail: 'True to repeat' },
      { label: 'volume', insertText: 'volume', kind: 'field', detail: 'Volume from 0 to 1' },
      { label: 'time', insertText: 'time', kind: 'field', detail: 'Playback position in seconds' },
      { label: 'duration', insertText: 'duration', kind: 'field', detail: 'Length in seconds' },
      { label: 'playing', insertText: 'playing', kind: 'field', detail: 'True while this player is playing' },
      { label: 'paused', insertText: 'paused', kind: 'field', detail: 'True while this player is paused' },
      { label: 'play', insertText: 'play', kind: 'function', detail: 'Start this player from the beginning' },
      { label: 'pause', insertText: 'pause', kind: 'function', detail: 'Pause this player' },
      { label: 'resume', insertText: 'resume', kind: 'function', detail: 'Continue this player' },
      { label: 'stop', insertText: 'stop', kind: 'function', detail: 'Stop this player' },
      { label: 'fade', insertText: 'fade', kind: 'function', detail: 'Fade volume over seconds' }
    ]
  }
  if (chain.length === 1 && chain[0] === 'game' && !colon) {
    return [
      { label: 'currentMenu', insertText: 'currentMenu', kind: 'field', detail: 'The open menu' },
      { label: 'state', insertText: 'state', kind: 'field', detail: 'Values kept across menu changes' },
      { label: 'openMenu', insertText: 'openMenu("${1}")', kind: 'snippet', detail: 'Open a menu by path' },
      { label: 'openModal', insertText: 'openModal("${1}")', kind: 'snippet', detail: 'Open a menu over the current one' },
      { label: 'currentModal', insertText: 'currentModal', kind: 'field', detail: 'The modal on top, or nil' },
      { label: 'closeModal', insertText: 'closeModal(game.currentModal)', kind: 'function', detail: 'Close this modal and any modal above it' },
      { label: 'loadCollection', insertText: 'loadCollection("${1}")', kind: 'snippet', detail: 'Load a collection by path' },
      { label: 'registerKey', insertText: 'registerKey(${1:BTN_A}, "${2:down}", ${3:onKey})', kind: 'function', detail: 'Listen for a key while this menu is on screen' },
      { label: 'keyDown', insertText: 'keyDown(${1:BTN_A})', kind: 'function', detail: 'True while a key is held' },
      { label: 'getMousePosition', insertText: 'getMousePosition()', kind: 'function', detail: 'Pointer position in the open menu, with x and y' },
      { label: 'audio', insertText: 'audio("${1:name}")', kind: 'snippet', detail: 'A reusable audio player' },
      { label: 'playSound', insertText: 'playSound("${1}")', kind: 'snippet', detail: 'Play an audio path once' },
      { label: 'volume', insertText: 'volume', kind: 'field', detail: 'Game volume from 0 to 1' },
      { label: 'stopAudio', insertText: 'stopAudio()', kind: 'function', detail: 'Stop every audio player and one-shot' },
      { label: 'pauseAudio', insertText: 'pauseAudio()', kind: 'function', detail: 'Pause audio that is playing now' },
      { label: 'resumeAudio', insertText: 'resumeAudio()', kind: 'function', detail: 'Resume audio paused by pauseAudio' },
      { label: 'saveSlot', insertText: 'saveSlot(${1:1})', kind: 'function', detail: 'Save the game into a slot' },
      { label: 'loadSlot', insertText: 'loadSlot(${1:1})', kind: 'function', detail: 'Load a slot and open that menu' },
      { label: 'slotInfo', insertText: 'slotInfo(${1:1})', kind: 'function', detail: 'Icon and local time for a slot, or nil' },
      { label: 'customSaveSlot', insertText: 'customSaveSlot(${1:1}, ${2:data}, ${3:info})', kind: 'function', detail: 'Store a table and its details' },
      { label: 'customLoadSlot', insertText: 'customLoadSlot(${1:1})', kind: 'function', detail: 'Return the table stored in a custom slot' },
      { label: 'customSlotInfo', insertText: 'customSlotInfo(${1:1})', kind: 'function', detail: 'Details stored with a custom slot, or nil' },
      { label: 'importSaves', insertText: 'importSaves()', kind: 'function', detail: 'Replace every save slot from a file' },
      { label: 'exportSaves', insertText: 'exportSaves()', kind: 'function', detail: 'Write every save slot to a file' },
      { label: 'importCustomSaves', insertText: 'importCustomSaves()', kind: 'function', detail: 'Replace every custom slot from a file' },
      { label: 'exportCustomSaves', insertText: 'exportCustomSaves()', kind: 'function', detail: 'Write every custom slot to a file' }
    ]
  }
  const resolved = resolveChain(chain, hints)
  if (resolved) return suggestResolved(resolved, colon)
  if (!colon && chain.length === 1) {
    const property = properties.find((item) => item.name === chain[0])
    if (property?.type === 'bookPage') {
      return [
        { label: 'book', insertText: 'book', kind: 'field', detail: 'Book path' },
        { label: 'page', insertText: 'page', kind: 'field', detail: 'Chapter/page path' }
      ]
    }
    if (property) return []
    return libraries[chain[0] ?? ''] ?? []
  }
  return []
}

function withGlobalFunctions(items: Suggestion[], names: string[] | undefined): Suggestion[] {
  if (!names || names.length === 0) return items
  const taken = new Set(items.map((item) => item.label))
  const extra = names.filter((name) => !taken.has(name)).map((name) => ({
    label: name,
    insertText: `${name}(`,
    kind: 'function' as const,
    detail: 'Global function'
  }))
  return extra.length === 0 ? items : [...items, ...extra]
}

function withProperties(items: Suggestion[], properties: ScriptProperty[]): Suggestion[] {
  if (properties.length === 0) return items
  const names = new Set(properties.map((property) => property.name))
  return [...properties.map(propertySuggestion), ...items.filter((item) => !names.has(item.label))]
}

function propertySuggestion(property: ScriptProperty): Suggestion {
  const type =
    property.type === 'text' || property.type === 'string'
      ? 'string'
      : property.type === 'bookPage'
        ? 'book and page'
        : property.type === 'boolean'
          ? 'true or false'
          : property.type === 'integer' || property.type === 'float'
            ? property.type
            : `${property.type} path`
  return {
    label: property.name,
    insertText: property.name,
    kind: 'field',
    detail: property.label === property.name ? type : `${property.label}. ${type}`
  }
}

function resolveChain(chain: string[], hints: ScriptHints): { kinds: Array<ScriptHost | 'any' | 'spawn'>; handles: ScriptHandle[]; functions: string[] } | null {
  if (chain[0] === 'parent' && hints.parent) {
    if (hints.parent === 'pageViewer') return walkHandles('pageViewer', [], chain.slice(1))
    if (hints.parent === 'canvas') return { kinds: ['menu', 'scene', 'composite'], handles: [], functions: [] }
    if (frameHosts.has(hints.parent)) return walkHandles(hints.parent, hints.parentHandles ?? [], chain.slice(1))
    return walkHandles(hints.parent, hints.handles, chain.slice(1))
  }
  if (chain[0] === 'game' && (chain[1] === 'currentMenu' || chain[1] === 'currentModal')) return walkHandles('menu', hints.handles, chain.slice(2))
  if (chain[0] !== 'self') return null
  if (chain.length === 1 && hints.hosts && hints.hosts.length > 1) return { kinds: hints.hosts, handles: hints.handles, functions: [] }
  if (hints.self === 'any') {
    if (chain.length !== 1) return null
    return { kinds: ['any'], handles: [], functions: [] }
  }
  const handles =
    hints.self === 'menu' || hints.self === 'scene' || hints.self === 'composite'
      ? hints.handles
      : hints.self === 'sceneViewer' || frameHosts.has(hints.self)
        ? hints.children ?? []
        : []
  return walkHandles(hints.self, handles, chain.slice(1))
}

type MemberKind = ScriptHost | 'spawn'

const spawnHosts = new Set<MemberKind>(['menu', 'scene', 'composite', 'sceneViewer', 'zField', 'verticalFrame', 'horizontalFrame', 'gridFrame'])

function walkHandles(kind: ScriptHost, handles: readonly ScriptHandle[], names: string[]): { kinds: MemberKind[]; handles: ScriptHandle[]; functions: string[] } | null {
  let kinds: MemberKind[] = [kind]
  let current = handles
  let functions: string[] = []
  for (const name of names) {
    if (name === 'new' && kinds.every((item) => spawnHosts.has(item))) {
      kinds = ['spawn']
      current = []
      functions = []
      continue
    }
    const matches = current.filter((handle) => handle.name === name)
    if (matches.length === 0) return null
    kinds = [...new Set(matches.map((handle) => handle.type))]
    functions = publishedNames(matches)
    current = matches.flatMap((handle) => handle.children ?? [])
  }
  return { kinds, handles: [...current], functions }
}

function publishedNames(handles: readonly ScriptHandle[]): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  for (const handle of handles) {
    for (const name of handle.functions ?? []) {
      if (seen.has(name)) continue
      seen.add(name)
      names.push(name)
    }
  }
  return names
}

function suggestResolved(resolved: { kinds: Array<ScriptHost | 'any' | 'spawn'>; handles: ScriptHandle[]; functions: string[] }, methodsOnly: boolean): Suggestion[] {
  if (resolved.kinds.length === 1 && resolved.kinds[0] === 'any') return componentFields(componentTypes, methodsOnly)
  return dedupe(
    resolved.kinds.flatMap((kind) => {
      if (kind === 'spawn') return methodsOnly ? [] : spawnSurface().map(apiSuggestion)
      if (kind === 'any') return componentFields(componentTypes, methodsOnly)
      const handles = kind === 'menu' || kind === 'scene' || kind === 'composite' || kind === 'sceneViewer' || frameHosts.has(kind) ? resolved.handles : []
      const suggestions = suggestHost(kind, handles, methodsOnly)
      if (methodsOnly) return suggestions
      return [...suggestions, ...functionSuggestions(resolved.functions, suggestions)]
    })
  )
}

function functionSuggestions(names: readonly string[], existing: readonly Suggestion[]): Suggestion[] {
  const taken = new Set(existing.map((item) => item.label))
  return names.filter((name) => !taken.has(name)).map((name) => ({
    label: name,
    insertText: `${name}()`,
    kind: 'function' as const,
    detail: 'A function on this component'
  }))
}

function suggestHost(kind: ScriptHost, handles: readonly ScriptHandle[], methodsOnly: boolean): Suggestion[] {
  if (kind === 'menu' || kind === 'scene') {
    const fields = canvasFields(kind, methodsOnly)
    if (methodsOnly) return fields
    return [...handleSuggestions(handles), ...fields]
  }
  const children = methodsOnly ? [] : handleSuggestions(handles)
  const own = componentFields([kind], methodsOnly).filter((item) => !children.some((child) => child.label === item.label))
  return [...children, ...own]
}

function dedupe(items: Suggestion[]): Suggestion[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.label)) return false
    seen.add(item.label)
    return true
  })
}

function handleSuggestions(handles: readonly ScriptHandle[]): Suggestion[] {
  const byName = new Map<string, Set<string>>()
  for (const handle of handles) {
    const types = byName.get(handle.name) ?? new Set<string>()
    types.add(handle.type)
    byName.set(handle.name, types)
  }
  return [...byName].map(([name, types]) => ({
    label: name,
    insertText: name,
    kind: 'field' as const,
    detail: [...types].map(capitalize).join(', ')
  }))
}

function apiSuggestion(entry: ApiEntry): Suggestion {
  return {
    label: entry.name,
    insertText: entry.insertText ?? entry.name,
    kind: entry.kind === 'call' ? 'function' : 'field',
    detail: entry.detail
  }
}

function canvasFields(kind: 'menu' | 'scene', methodsOnly: boolean): Suggestion[] {
  const surface = canvasSurface(kind)
  return [...surface.shared, ...surface.own].filter((entry) => !methodsOnly || entry.kind === 'call').map(apiSuggestion)
}

function componentFields(types: readonly MenuComponent['type'][], methodsOnly: boolean): Suggestion[] {
  const items = types.flatMap((type) => {
    const surface = componentSurface(type)
    const entries = [...surface.own, ...surface.shared]
    return entries.filter((entry) => !methodsOnly || entry.kind === 'call').map(apiSuggestion)
  })
  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.label)) return false
    seen.add(item.label)
    return true
  })
}

function fields(names: string[]): Suggestion[] {
  return names.map((name) => ({ label: name, insertText: `${name}(`, kind: 'function' as const, detail: '' }))
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

function memberContext(beforeWord: string): { chain: string[]; colon: boolean } | null {
  const match = /([A-Za-z_][A-Za-z0-9_]*(?:[.:][A-Za-z_][A-Za-z0-9_]*)*)([.:])$/.exec(beforeWord)
  if (!match?.[1] || !match[2]) return null
  return { chain: match[1].split(/[.:]/), colon: match[2] === ':' }
}

function inComment(beforeWord: string): boolean {
  let quote: '"' | "'" | null = null
  for (let index = 0; index < beforeWord.length; index += 1) {
    const char = beforeWord[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '-' && beforeWord[index + 1] === '-') return true
  }
  return false
}

function inString(beforeWord: string): boolean {
  let quote: '"' | "'" | null = null
  for (let index = 0; index < beforeWord.length; index += 1) {
    const char = beforeWord[index]
    if (!quote) {
      if (char === '"' || char === "'") quote = char
      else if (char === '-' && beforeWord[index + 1] === '-') return false
      continue
    }
    if (char === '\\') index += 1
    else if (char === quote) quote = null
  }
  return quote !== null
}
