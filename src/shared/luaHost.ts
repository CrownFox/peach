import lua from 'fengari/src/lua.js'
import lauxlib from 'fengari/src/lauxlib.js'
import { to_jsstring, to_luastring } from 'fengari/src/fengaricore.js'
import { luaopen_base } from 'fengari/src/lbaselib.js'
import { luaopen_math } from 'fengari/src/lmathlib.js'
import { luaopen_string } from 'fengari/src/lstrlib.js'
import { luaopen_table } from 'fengari/src/ltablib.js'
import { luaopen_utf8 } from 'fengari/src/lutf8lib.js'
import {
  addWorkingEntry,
  collectionLoadError,
  createWorkingCollection,
  findWorkingEntry,
  loadWorkingCollection,
  removeWorkingEntry,
  removeWorkingEntryByKey,
  saveWorkingCollection,
  setWorkingField,
  workingFieldValue,
  type CollectionScalar,
  type WorkingCollection,
  type WorkingEntry
} from './collections'
import { canvasColliders, containingPoint, overlapping, type WorldCollider } from './collisions'
import { menuPoint, surveyPointer, type MouseTarget, type Point } from './pointer'
import { componentCall, componentProperty, componentSharedKeys, componentSpan, readEnabled } from './runtime'
import { compositeById, instanceEnabled, instanceId, instanceVisible, resolvePiece, scenePieceAllows, visitPieces, type Piece } from './composites'
import { advancePlayback, spriteView, playbackSteps, type PlaybackStep, type SpritePlayback } from './spritePlay'
import { restartSprite, type ComponentOverride } from './overrides'
import { childCell, isFrame, isGrid, layoutFrame, moveCell, nextCell } from './frameLayout'
import { canvasComponents, directPieces, findByHandle, findInList, handleTaken } from './zField'
import { readComponentProperty, writeComponentProperty, type SceneOverrides, type ScriptValue } from './overrides'
import { assetLocationOf, findAssetByLocation } from './refs'
import { imageForTileset, indexInTileset, mapSize, paintCell, readCell, tilemapCellSize, tilesetById } from './tiles'
import { parseSceneNodeId, parseSharedSceneId, sceneById, sharedSceneId, viewerScene } from './sceneCamera'
import { KEYS } from './keys'
import { type SavedOverride, type SavedPiece, type SavedScene, type SavedScriptEnv, type SavedUpvalue, type SavedValue, type SaveKind, slotNumber } from './saves'
import { snapshotBook, clipDisplay, decodeBookPage, displayLength, doodadScripts, findPage, inputValue, mixinFaces, mixinScripts, pageFieldValue, playDisplay, type LoadedBook, type PageDisplay } from './books'
import { componentProperties, scriptPropertyNumber, type ScriptPropertyType } from './scriptProperties'
import { binPlace, buildSpawned, canvasList, fieldBin, isSpawnKind, spawnKinds, type AddedMap, type SpawnKind, type SpawnRequest } from './spawned'
import type { AudioEngine } from './audioEngine'
import type { SpriteAnimation, Asset, BookPage, CompositeAsset, ImageAsset, MenuAsset, MenuComponent, PageField, SceneAsset } from './types'

export type PlayFrame = {
  menuId: string
  overrides: SceneOverrides
}

type LogTone = 'message' | 'error'
type TextReveal = { shown: number; total: number; playing: boolean; carry: number }

type HostHooks = {
  assets: () => Asset[]
  log: (tone: LogTone, text: string) => void
  openLocation: (location: string) => void
  openModal: (location: string) => void
  closeModal: (frame: PlayFrame) => void
  changed: () => void
  saveAuto: (index: number, image: string | null) => void
  loadAuto: (index: number) => void
  autoInfo: (index: number) => { image: string | null; time: string } | null
  saveCustom: (index: number, data: SavedValue, meta: SavedValue) => void
  loadCustom: (index: number) => SavedValue | null
  customInfo: (index: number) => SavedValue | null
  transferSaves: (kind: SaveKind, direction: 'import' | 'export') => void
  globalScripts: () => string[]
  audio: () => AudioEngine
}

type DueSprite = {
  id: string
  name: string
  animation: SpriteAnimation
  /** The sprite's playback when it was planned, to see whether another handler took it over. */
  before: string
  steps: PlaybackStep[]
  next: SpritePlayback
}

const positionStamp = (state: ComponentOverride | undefined): string =>
  JSON.stringify([state?.spriteRef, state?.animation, state?.frame, state?.frameTime, state?.reported])

const playbackStamp = (state: ComponentOverride | undefined): string =>
  JSON.stringify([positionStamp(state), state?.playing, state?.finished])

type CompiledScene = {
  envRef: number
  failed: boolean
  loaded: boolean
  stamp: string
}

type ProxySlot = {
  id: number
  ref: number
}

type PersistentScene = {
  stamp: string
  envRef: number
  failed: boolean
  components: Map<string, number>
  composites: Map<string, number>
  compositeFailed: Set<string>
  overrides: SceneOverrides
  added: AddedMap
  proxies: Map<string, ProxySlot>
}

type CompiledMenu = {
  stamp: string
  menuRef: number
  components: Map<string, number>
  composites: Map<string, number>
  scenes: Map<string, CompiledScene>
}

type SpawnTarget = {
  frame: PlayFrame
  parent: string
  field?: string
  parentRef: number
  stack: string[]
}

type RuntimeObject =
  | { kind: 'menu'; frame: PlayFrame }
  | { kind: 'component'; frame: PlayFrame; componentId: string }
  | { kind: 'composite'; frame: PlayFrame; instanceId: string }
  | { kind: 'frame'; frame: PlayFrame; instanceId: string }
  | { kind: 'scene'; frame: PlayFrame; sceneId: string }

const S = (value: string) => to_luastring(value)
const omitted = Symbol('omit')

function proxyKey(object: RuntimeObject): string {
  if (object.kind === 'menu') return 'menu'
  if (object.kind === 'scene') return `scene\0${object.sceneId}`
  if (object.kind === 'component') return `component\0${object.componentId}`
  if (object.kind === 'composite') return `composite\0${object.instanceId}`
  return `frame\0${object.instanceId}`
}

function sceneOwnsProxy(sceneId: string, key: string): boolean {
  if (key === `scene\0${sceneId}`) return true
  const id = key.slice(key.indexOf('\0') + 1)
  return id.startsWith(`scene:${sceneId}/`)
}

const pageViewerOwn = new Set(['load', 'get', 'getInput', 'book', 'page', 'panel', 'progressive', 'rate', 'finished', 'start', 'stop', 'resume', 'finish', 'scrollable', 'scrollTo'])

function pageText(value: ScriptValue | undefined): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return ''
}

export class LuaHost {
  private readonly state = lauxlib.luaL_newstate()
  private readonly objects = new Map<number, RuntimeObject>()
  private readonly proxies = new Map<PlayFrame, Map<string, ProxySlot>>()
  private readonly pins = new Map<string, number>()
  private readonly collections = new Map<number, WorkingCollection>()
  private readonly collectionPaths = new Map<number, string>()
  private readonly books = new Map<number, LoadedBook>()
  private readonly compiled = new Map<PlayFrame, CompiledMenu>()
  private readonly persistent = new Map<string, PersistentScene>()
  private readonly added = new Map<PlayFrame, AddedMap>()
  private readonly restored = new Map<string, SavedScene>()
  private sceneReady = false
  private readonly pageMethods = new Map<PlayFrame, Map<string, number>>()
  private readonly keys = new Map<PlayFrame, Map<string, { down?: number; up?: number }>>()
  private readonly held = new Set<string>()
  private readonly updateFailed = new Set<PlayFrame>()
  private readonly compositeFailed = new Map<PlayFrame, Set<string>>()
  private readonly spriteFailed = new Map<PlayFrame, Set<string>>()
  private readonly presented = new Map<PlayFrame, Set<string>>()
  private typing = false
  private displayScale = 1
  private pointer: Point | null = null
  private viewport = { width: 0, height: 0 }
  private readonly reveals = new Map<PlayFrame, Map<string, TextReveal>>()
  private menuFrame: PlayFrame | null = null
  private modalFrame: PlayFrame | null = null
  private nextId = 1
  private readonly modalFrames = new Set<PlayFrame>()
  private clicking = new Set<string>()
  private changing = new Set<string>()

  constructor(private readonly hooks: HostHooks) {
    this.openLibraries()
    this.installGame()
    this.installGlobals()
  }

  dispose(): void {
    for (const frame of this.compiled.keys()) this.release(frame)
    this.forgetPersistent()
    lua.lua_close(this.state)
  }

  clearMenu(): void {
    this.setCurrentMenu(null)
    this.setCurrentModal(null)
  }

  clearModal(): void {
    this.setCurrentModal(null)
  }

  release(frame: PlayFrame): void {
    this.parkPersistent(frame)
    this.dropFrameProxies(frame)
    this.dropFrameMethods(frame)
    this.dropKeys(frame)
    this.updateFailed.delete(frame)
    this.compositeFailed.delete(frame)
    this.spriteFailed.delete(frame)
    this.presented.delete(frame)
    this.reveals.delete(frame)
    const compiled = this.compiled.get(frame)
    this.modalFrames.delete(frame)
    if (!compiled) return
    this.unref(compiled.menuRef)
    for (const ref of compiled.components.values()) this.unref(ref)
    for (const ref of compiled.composites.values()) this.unref(ref)
    for (const scene of compiled.scenes.values()) this.unref(scene.envRef)
    this.compiled.delete(frame)
    this.added.delete(frame)
  }

  presentModal(frame: PlayFrame, runOnLoad: boolean): void {
    this.modalFrames.add(frame)
    this.prepare(frame, runOnLoad)
  }

  open(frame: PlayFrame): void {
    this.prepare(frame, true)
  }

  show(frame: PlayFrame): void {
    this.prepare(frame, false)
  }

  activate(frame: PlayFrame, componentId: string): void {
    if (this.clicking.has(componentId)) return
    const menu = this.menu(frame.menuId)
    const target = this.activationTarget(frame, componentId)
    const component = menu && target ? resolvePiece(menu, this.hooks.assets(), target.id, this.added.get(frame))?.component : null
    if (!menu || !target || !component) return
    if (!target.allowed) return
    if (component.type !== 'button' && component.type !== 'image' && component.type !== 'sprite') return
    this.prepare(frame, false)
    const compiled = this.compiled.get(frame)
    const env = compiled?.components.get(target.id)
    if (!env) return
    this.clicking.add(componentId)
    try {
      this.setSelf(env, { kind: 'component', frame, componentId: target.id })
      this.callHook(env, 'onInteract', `${component.name} onInteract`)
    } finally {
      this.clicking.delete(componentId)
    }
  }

  usable(frame: PlayFrame, componentId: string): boolean {
    return this.activationTarget(frame, componentId)?.allowed ?? false
  }

  emitChange(frame: PlayFrame, componentId: string): void {
    if (this.changing.has(componentId)) return
    if (!this.activationTarget(frame, componentId)?.allowed) return
    const menu = this.menu(frame.menuId)
    const component = menu ? resolvePiece(menu, this.hooks.assets(), componentId, this.added.get(frame))?.component : null
    if (!menu || !component) return
    this.prepare(frame, false)
    const env = this.compiled.get(frame)?.components.get(componentId)
    if (!env) return
    this.changing.add(componentId)
    try {
      this.setSelf(env, { kind: 'component', frame, componentId })
      this.callHook(env, 'onChange', `${component.name} onChange`)
    } finally {
      this.changing.delete(componentId)
    }
  }

  private prepare(frame: PlayFrame, runOnLoad: boolean): void {
    const menu = this.menu(frame.menuId)
    if (!menu) return
    this.sceneReady = false
    const modal = this.modalFrames.has(frame)
    const stamp = scriptStamp(menu, this.hooks.assets())
    const existing = this.compiled.get(frame)
    if (!existing || existing.stamp !== stamp || runOnLoad) {
      this.release(frame)
      if (modal) this.modalFrames.add(frame)
    }
    if (modal) this.setCurrentModal({ kind: 'menu', frame })
    else this.setCurrentMenu({ kind: 'menu', frame })
    if (!existing || existing.stamp !== stamp || runOnLoad) this.compile(frame, menu, stamp)
    else this.adoptPersistent(frame, menu)
    this.refreshProperties(frame)
    this.sceneReady = true
    this.restoreSceneState(frame)
    if (!runOnLoad) {
      this.runSceneShows(frame)
      return
    }
    this.loadPages(frame)
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    this.runSceneLoads(frame)
    this.runSceneShows(frame)
    this.runCompositeLoads(frame, menu.components, '', [])
    this.runCompositeShows(frame, menu.components, '', [])
    this.setSelf(compiled.menuRef, { kind: 'menu', frame })
    this.callHook(compiled.menuRef, 'onLoad', `${menu.name} onLoad`)
    this.runSceneShows(frame)
  }

  private compile(frame: PlayFrame, menu: MenuAsset, stamp: string): void {
    const menuRef = this.newEnv(null)
    this.setSelf(menuRef, { kind: 'menu', frame })
    this.setParent(menuRef, null)
    this.runSources(menuRef, sourceFor(this.hooks.assets(), menu.scriptId), menu.script, menu.name)
    const components = new Map<string, number>()
    const composites = new Map<string, number>()
    this.compilePieces(frame, menu.components, menuRef, '', [], components, composites)
    const scenes = new Map<string, CompiledScene>()
    this.compiled.set(frame, { stamp, menuRef, components, composites, scenes })
    this.attachAuthoredScenes(frame, menu)
  }

  private compilePieces(
    frame: PlayFrame,
    components: MenuComponent[],
    parentRef: number,
    parent: string,
    stack: string[],
    componentEnvs: Map<string, number>,
    compositeEnvs: Map<string, number>
  ): void {
    for (const component of directPieces(components)) {
      const id = parent ? `${parent}/${component.id}` : component.id
      if (component.type === 'composite' && component.compositeId && !stack.includes(component.compositeId)) {
        const asset = compositeById(this.hooks.assets(), component.compositeId)
        if (!asset) continue
        const env = this.newEnv(parentRef)
        compositeEnvs.set(id, env)
        this.setSelf(env, { kind: 'composite', frame, instanceId: id })
        this.setParent(env, this.containerObject(frame, parent))
        this.bindProperties(env, component, asset)
        this.runSources(env, sourceFor(this.hooks.assets(), asset.scriptId), asset.script, asset.name)
        this.compilePieces(frame, asset.components, env, id, [...stack, asset.id], componentEnvs, compositeEnvs)
        continue
      }
      if (isFrame(component)) {
        const env = this.newEnv(parentRef)
        componentEnvs.set(id, env)
        this.setSelf(env, { kind: 'frame', frame, instanceId: id })
        this.setParent(env, this.containerObject(frame, parent))
        this.bindProperties(env, component, null)
        this.runSources(env, sourceFor(this.hooks.assets(), component.scriptId), component.script, component.name)
        this.compilePieces(frame, component.children, env, id, stack, componentEnvs, compositeEnvs)
        continue
      }
      if (component.type === 'composite') continue
      const env = this.newEnv(parentRef)
      componentEnvs.set(id, env)
      this.setSelf(env, { kind: 'component', frame, componentId: id })
      this.setParent(env, this.containerObject(frame, parent))
      this.bindProperties(env, component, null)
      this.runSources(env, sourceFor(this.hooks.assets(), component.scriptId), component.script, component.name)
    }
  }

  private runCompositeLoads(frame: PlayFrame, components: MenuComponent[], parent: string, stack: string[], includeAdded = true): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    const list = directPieces(canvasList(components, this.added.get(frame), parent, includeAdded))
    for (const component of list) {
      const id = parent ? `${parent}/${component.id}` : component.id
      if (component.type === 'composite' && component.compositeId && !stack.includes(component.compositeId)) {
        const asset = compositeById(this.hooks.assets(), component.compositeId)
        if (!asset) continue
        this.runCompositeLoads(frame, asset.components, id, [...stack, asset.id])
        const env = compiled.composites.get(id)
        if (!env) continue
        this.setSelf(env, { kind: 'composite', frame, instanceId: id })
        this.callHook(env, 'onLoad', `${asset.name} onLoad`)
        continue
      }
      if (isFrame(component)) {
        this.runCompositeLoads(frame, component.children, id, stack)
        const env = compiled.components.get(id)
        if (!env) continue
        this.setSelf(env, { kind: 'frame', frame, instanceId: id })
        this.callHook(env, 'onLoad', `${component.name} onLoad`)
        continue
      }
      if (component.type === 'composite') continue
      const env = compiled.components.get(id)
      if (!env) continue
      this.setSelf(env, { kind: 'component', frame, componentId: id })
      this.callHook(env, 'onLoad', `${component.name} onLoad`)
    }
  }

  private runCompositeShows(frame: PlayFrame, components: MenuComponent[], parent: string, stack: string[], includeAdded = true): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    const list = directPieces(canvasList(components, this.added.get(frame), parent, includeAdded))
    for (const component of list) {
      if (component.type !== 'composite' || !component.compositeId || stack.includes(component.compositeId)) continue
      const asset = compositeById(this.hooks.assets(), component.compositeId)
      if (!asset) continue
      const id = parent ? `${parent}/${component.id}` : component.id
      this.runCompositeShows(frame, asset.components, id, [...stack, asset.id])
      if (this.presented.get(frame)?.has(id)) continue
      const env = compiled.composites.get(id)
      if (!env) continue
      this.claimShow(frame, id)
      this.setSelf(env, { kind: 'composite', frame, instanceId: id })
      this.callHook(env, 'onShow', `${asset.name} onShow`)
    }
  }

  private runSceneShows(frame: PlayFrame): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    for (const [sceneId, runtime] of compiled.scenes) {
      const mark = `scene:${sceneId}`
      if (this.presented.get(frame)?.has(mark)) continue
      if (!this.sceneShown(frame, sceneId)) continue
      const scene = sceneById(this.hooks.assets(), sceneId)
      if (!scene) continue
      this.claimShow(frame, mark)
      this.runCompositeShows(frame, scene.components, mark, [scene.id])
      this.setSelf(runtime.envRef, { kind: 'scene', frame, sceneId })
      this.callHook(runtime.envRef, 'onShow', `${scene.name} onShow`)
    }
  }

  private claimShow(frame: PlayFrame, id: string): void {
    let shown = this.presented.get(frame)
    if (!shown) {
      shown = new Set()
      this.presented.set(frame, shown)
    }
    shown.add(id)
  }

  private runSources(envRef: number, shared: string, inline: string, label: string): void {
    this.runLoose(shared, `${label} script`, envRef)
    this.runLoose(inline, `${label} inline`, envRef)
  }

  private runLoose(source: string, name: string, envRef: number): void {
    if (!source.trim()) return
    try {
      this.runChunk(source, name, envRef)
    } catch (error) {
      this.hooks.log('error', error instanceof Error ? error.message : 'Script error')
    }
  }

  private runChunk(source: string, name: string, envRef: number): void {
    const top = lua.lua_gettop(this.state)
    const bytes = to_luastring(source)
    if (lauxlib.luaL_loadbuffer(this.state, bytes, bytes.length, S(`@${name}`)) !== lua.LUA_OK) {
      const message = this.errorText()
      lua.lua_settop(this.state, top)
      throw new Error(message)
    }
    this.pushRef(envRef)
    if (lua.lua_setupvalue(this.state, -2, 1) === null) lua.lua_pop(this.state, 1)
    if (lua.lua_pcall(this.state, 0, 0, 0) !== lua.LUA_OK) {
      const message = this.errorText()
      lua.lua_settop(this.state, top)
      throw new Error(message)
    }
    lua.lua_settop(this.state, top)
  }

  /** Runs a function defined on `envRef`, when there is one. False when it raised an error. */
  private callHook(envRef: number, name: string, label: string, args: readonly (string | number)[] = []): boolean {
    const top = lua.lua_gettop(this.state)
    this.pushRef(envRef)
    lua.lua_pushstring(this.state, S(name))
    lua.lua_rawget(this.state, -2)
    if (!lua.lua_isfunction(this.state, -1)) {
      lua.lua_settop(this.state, top)
      return true
    }
    for (const value of args) {
      if (typeof value === 'number') lua.lua_pushinteger(this.state, value)
      else lua.lua_pushstring(this.state, S(value))
    }
    const passed = lua.lua_pcall(this.state, args.length, 0, 0) === lua.LUA_OK
    if (!passed) this.hooks.log('error', `${label}: ${this.errorText()}`)
    lua.lua_settop(this.state, top)
    return passed
  }

  private openLibraries(): void {
    const libs: [string, (state: unknown) => number][] = [
      ['_G', luaopen_base],
      ['string', luaopen_string],
      ['table', luaopen_table],
      ['math', luaopen_math],
      ['utf8', luaopen_utf8]
    ]
    for (const [name, open] of libs) {
      lauxlib.luaL_requiref(this.state, S(name), open, 1)
      lua.lua_pop(this.state, 1)
    }
    for (const name of ['dofile', 'loadfile', 'load', 'require']) {
      lua.lua_pushnil(this.state)
      lua.lua_setglobal(this.state, S(name))
    }
    lua.lua_pushcfunction(this.state, (L: unknown) => this.print(L))
    lua.lua_setglobal(this.state, S('print'))
  }

  private installGlobals(): void {
    const seen = new Set<string>()
    for (const id of this.hooks.globalScripts()) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      const asset = this.hooks.assets().find((item) => item.id === id && item.type === 'script')
      if (!asset || asset.type !== 'script' || !asset.source.trim()) continue
      this.runGlobal(asset.source, asset.name)
    }
  }

  private runGlobal(source: string, name: string): void {
    const top = lua.lua_gettop(this.state)
    const bytes = to_luastring(source)
    if (lauxlib.luaL_loadbuffer(this.state, bytes, bytes.length, S(`@${name} global`)) !== lua.LUA_OK) {
      this.hooks.log('error', `${name}: ${this.errorText()}`)
      lua.lua_settop(this.state, top)
      return
    }
    lua.lua_pushglobaltable(this.state)
    if (lua.lua_setupvalue(this.state, -2, 1) === null) lua.lua_pop(this.state, 1)
    if (lua.lua_pcall(this.state, 0, 0, 0) !== lua.LUA_OK) {
      this.hooks.log('error', `${name}: ${this.errorText()}`)
      lua.lua_settop(this.state, top)
    }
  }

  private installGame(): void {
    lua.lua_newtable(this.state)
    lua.lua_newtable(this.state)
    lua.lua_setfield(this.state, -2, S('state'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.openMenu(L))
    lua.lua_setfield(this.state, -2, S('openMenu'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.openModal(L))
    lua.lua_setfield(this.state, -2, S('openModal'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.closeModal(L))
    lua.lua_setfield(this.state, -2, S('closeModal'))
    lua.lua_pushnil(this.state)
    lua.lua_setfield(this.state, -2, S('currentModal'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.loadCollection(L))
    lua.lua_setfield(this.state, -2, S('loadCollection'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.registerKey(L))
    lua.lua_setfield(this.state, -2, S('registerKey'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.keyDown(L))
    lua.lua_setfield(this.state, -2, S('keyDown'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gameMouse(L))
    lua.lua_setfield(this.state, -2, S('getMousePosition'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gameAudio(L))
    lua.lua_setfield(this.state, -2, S('audio'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gamePlaySound(L))
    lua.lua_setfield(this.state, -2, S('playSound'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gameStopAudio(L))
    lua.lua_setfield(this.state, -2, S('stopAudio'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gamePauseAudio(L))
    lua.lua_setfield(this.state, -2, S('pauseAudio'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gameResumeAudio(L))
    lua.lua_setfield(this.state, -2, S('resumeAudio'))
    for (const [name, method] of [
      ['saveSlot', this.saveSlot],
      ['loadSlot', this.loadSlot],
      ['slotInfo', this.slotInfo],
      ['customSaveSlot', this.customSaveSlot],
      ['customLoadSlot', this.customLoadSlot],
      ['customSlotInfo', this.customSlotInfo],
      ['importSaves', this.importSaves],
      ['exportSaves', this.exportSaves],
      ['importCustomSaves', this.importCustomSaves],
      ['exportCustomSaves', this.exportCustomSaves]
    ] as const) {
      lua.lua_pushcfunction(this.state, (L: unknown) => method.call(this, L))
      lua.lua_setfield(this.state, -2, S(name))
    }
    lua.lua_newtable(this.state)
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gameIndex(L))
    lua.lua_setfield(this.state, -2, S('__index'))
    lua.lua_pushcfunction(this.state, (L: unknown) => this.gameNewIndex(L))
    lua.lua_setfield(this.state, -2, S('__newindex'))
    lua.lua_setmetatable(this.state, -2)
    lua.lua_setglobal(this.state, S('game'))
    this.installKeys()
  }

  private print(L: unknown): number {
    const count = lua.lua_gettop(L)
    const parts: string[] = []
    for (let index = 1; index <= count; index += 1) {
      const text = lua.lua_tojsstring(L, index)
      parts.push(typeof text === 'string' ? text : '?')
    }
    this.hooks.log('message', parts.join('\t'))
    return 0
  }

  pressKey(code: string, edge: 'down' | 'up', fire = true): boolean {
    if (code) {
      if (edge === 'down') this.held.add(code)
      else this.held.delete(code)
    }
    const frame = this.modalFrame ?? this.menuFrame
    const ref = frame ? this.keys.get(frame)?.get(code)?.[edge] : undefined
    if (ref === undefined) return false
    if (!fire) return true
    const top = lua.lua_gettop(this.state)
    this.pushRef(ref)
    if (lua.lua_pcall(this.state, 0, 0, 0) !== lua.LUA_OK) {
      this.hooks.log('error', `Key: ${this.errorText()}`)
      lua.lua_settop(this.state, top)
    }
    return true
  }

  setTyping(typing: boolean): void {
    this.typing = typing
  }

  setDisplayScale(scale: number): void {
    this.displayScale = Number.isFinite(scale) && scale > 0 ? scale : 1
  }

  rememberPointer(point: Point | null, viewport: { width: number; height: number }): void {
    this.pointer = point
    this.viewport = viewport
  }

  dispatchMouse(frame: PlayFrame, targets: readonly MouseTarget[], name: 'onMouseDown' | 'onMouseUp' | 'onMouseEnter' | 'onMouseLeave'): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    for (const target of targets) {
      const env = this.mouseEnv(compiled, target)
      if (env === undefined) continue
      this.setSelf(env, this.mouseObject(frame, target))
      this.callHook(env, name, `${target.name} ${name}`)
    }
  }

  advanceUpdate(frame: PlayFrame, elapsedMs: number): void {
    const dt = Math.min(Math.max(elapsedMs, 0), 100) / 1000
    if (dt <= 0) return
    const menu = this.menu(frame.menuId)
    if (menu) this.runCompositeUpdates(frame, menu.components, '', [], dt)
    this.runMenuUpdate(frame, dt)
    this.runSceneShows(frame)
    this.runSceneUpdates(frame, dt)
  }

  /** Moves the sprites on this menu and its shown scenes forward and runs their playback events. True when a picture changed. */
  advanceSprites(frame: PlayFrame, elapsedMs: number): boolean {
    const menu = this.menu(frame.menuId)
    const elapsed = Math.min(Math.max(elapsedMs, 0), 500)
    if (!menu || elapsed <= 0) return false
    const assets = this.hooks.assets()
    const added = this.added.get(frame)
    const due: DueSprite[] = []
    const step = ({ instanceId: id, component }: Piece): void => {
      if (component.type !== 'sprite') return
      const current = frame.overrides[id]
      const view = spriteView(component, current, assets)
      if (!view?.animation || !view.playing || view.finished || view.animation.frames.length === 0) return
      const steps = playbackSteps(view.animation, view, elapsed)
      if (!current?.reported) steps.unshift({ frame: view.frame, time: view.time, playing: true, finished: false, looped: false })
      const next = advancePlayback(view.animation, view, elapsed)
      due.push({ id, name: component.name, animation: view.animation, before: playbackStamp(current), steps, next })
    }
    visitPieces(menu, assets, step, added)
    for (const sceneId of this.compiled.get(frame)?.scenes.keys() ?? []) {
      if (!this.sceneShown(frame, sceneId)) continue
      const scene = sceneById(assets, sceneId)
      if (scene) visitPieces(scene, assets, step, added, `scene:${sceneId}`)
    }
    // Events run after every sprite is planned, because a handler can change, add, or remove sprites.
    const compiled = this.compiled.get(frame)
    const shown = this.modalFrame ?? this.menuFrame
    const onScreen = (): boolean => this.compiled.get(frame) === compiled && (this.modalFrame ?? this.menuFrame) === shown
    for (const sprite of due) {
      if (!onScreen()) break
      this.playSprite(frame, sprite, onScreen)
    }
    return due.some((sprite) => sprite.steps.length > 0)
  }

  /**
   * Walks a sprite through the frames it reached, running its events at each one.
   * A handler that changes what the sprite is doing, or leaves the menu, ends the walk there.
   */
  private playSprite(frame: PlayFrame, sprite: DueSprite, onScreen: () => boolean): void {
    const { id, animation } = sprite
    if (playbackStamp(frame.overrides[id]) !== sprite.before) return
    const write = (state: SpritePlayback): ComponentOverride =>
      (frame.overrides[id] = { ...frame.overrides[id], frame: state.frame, frameTime: state.time, playing: state.playing, finished: state.finished, reported: true })
    const env = this.compiled.get(frame)?.components.get(id)
    if (env !== undefined) {
      for (const reached of sprite.steps) {
        const written = write(reached)
        const events: [string, (string | number)[]][] = []
        if (reached.finished) {
          events.push(['onFinish', [animation.name]])
        } else {
          if (reached.looped) events.push(['onLoop', [animation.name]])
          events.push(['onFrame', [reached.frame + 1, animation.name]])
          const named = animation.frames[reached.frame]?.event
          if (named) events.push(['onFrameEvent', [named]])
        }
        for (const [hook, args] of events) {
          this.fireSpriteHook(frame, env, id, sprite.name, hook, args)
          if (!onScreen() || this.compiled.get(frame)?.components.get(id) !== env) return
          // Holding the sprite still lets this frame report. A new position does not.
          if (positionStamp(frame.overrides[id]) !== positionStamp(written)) return
        }
        if (playbackStamp(frame.overrides[id]) !== playbackStamp(written)) return
      }
    }
    write(sprite.next)
  }

  /** A handler that fails is written once and stays off until the menu opens again. */
  private fireSpriteHook(frame: PlayFrame, env: number, id: string, name: string, hook: string, args: (string | number)[]): void {
    const key = `${id} ${hook}`
    if (this.spriteFailed.get(frame)?.has(key)) return
    this.setSelf(env, { kind: 'component', frame, componentId: id })
    if (this.callHook(env, hook, `${name} ${hook}`, args)) return
    const failed = this.spriteFailed.get(frame) ?? new Set<string>()
    this.spriteFailed.set(frame, failed.add(key))
  }

  private runMenuUpdate(frame: PlayFrame, dt: number): void {
    if (this.updateFailed.has(frame)) return
    const compiled = this.compiled.get(frame)
    const menu = this.menu(frame.menuId)
    if (!compiled || !menu) return
    const top = lua.lua_gettop(this.state)
    this.pushRef(compiled.menuRef)
    lua.lua_pushstring(this.state, S('onUpdate'))
    lua.lua_rawget(this.state, -2)
    if (!lua.lua_isfunction(this.state, -1)) {
      lua.lua_settop(this.state, top)
      return
    }
    lua.lua_remove(this.state, -2)
    this.setSelf(compiled.menuRef, { kind: 'menu', frame })
    lua.lua_pushnumber(this.state, dt)
    if (lua.lua_pcall(this.state, 1, 0, 0) !== lua.LUA_OK) {
      this.updateFailed.add(frame)
      this.hooks.log('error', `${menu.name} onUpdate: ${this.errorText()}`)
      lua.lua_settop(this.state, top)
    }
  }

  private runCompositeUpdates(frame: PlayFrame, components: MenuComponent[], parent: string, stack: string[], dt: number, includeAdded = true): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    const list = directPieces(canvasList(components, this.added.get(frame), parent, includeAdded))
    for (const component of list) {
      if (component.type !== 'composite' || !component.compositeId || stack.includes(component.compositeId)) continue
      const asset = compositeById(this.hooks.assets(), component.compositeId)
      if (!asset) continue
      const id = parent ? `${parent}/${component.id}` : component.id
      this.runCompositeUpdates(frame, asset.components, id, [...stack, asset.id], dt)
      if (this.compositeFailed.get(frame)?.has(id)) continue
      const env = compiled.composites.get(id)
      if (!env) continue
      const top = lua.lua_gettop(this.state)
      this.pushRef(env)
      lua.lua_pushstring(this.state, S('onUpdate'))
      lua.lua_rawget(this.state, -2)
      if (!lua.lua_isfunction(this.state, -1)) {
        lua.lua_settop(this.state, top)
        continue
      }
      lua.lua_remove(this.state, -2)
      this.setSelf(env, { kind: 'composite', frame, instanceId: id })
      lua.lua_pushnumber(this.state, dt)
      if (lua.lua_pcall(this.state, 1, 0, 0) !== lua.LUA_OK) {
        const failed = this.compositeFailed.get(frame) ?? new Set<string>()
        failed.add(id)
        this.compositeFailed.set(frame, failed)
        this.hooks.log('error', `${asset.name} onUpdate: ${this.errorText()}`)
        lua.lua_settop(this.state, top)
      }
    }
  }

  private runSceneUpdates(frame: PlayFrame, dt: number): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    for (const [sceneId, runtime] of compiled.scenes) {
      if (!this.sceneShown(frame, sceneId)) continue
      const scene = sceneById(this.hooks.assets(), sceneId)
      if (!scene) continue
      this.runCompositeUpdates(frame, scene.components, `scene:${scene.id}`, [scene.id], dt)
      if (runtime.failed) continue
      const top = lua.lua_gettop(this.state)
      this.pushRef(runtime.envRef)
      lua.lua_pushstring(this.state, S('onUpdate'))
      lua.lua_rawget(this.state, -2)
      if (!lua.lua_isfunction(this.state, -1)) {
        lua.lua_settop(this.state, top)
        continue
      }
      lua.lua_remove(this.state, -2)
      this.setSelf(runtime.envRef, { kind: 'scene', frame, sceneId })
      lua.lua_pushnumber(this.state, dt)
      if (lua.lua_pcall(this.state, 1, 0, 0) !== lua.LUA_OK) {
        runtime.failed = true
        this.hooks.log('error', `${scene.name} onUpdate: ${this.errorText()}`)
        lua.lua_settop(this.state, top)
      }
    }
  }

  private activationTarget(frame: PlayFrame, componentId: string): { id: string; allowed: boolean } | null {
    const menu = this.menu(frame.menuId)
    if (!menu) return null
    const parsed = parseSceneNodeId(componentId)
    if (parsed) {
      const viewer = resolvePiece(menu, this.hooks.assets(), parsed.viewerId, this.added.get(frame))
      if (viewer?.component.type !== 'sceneViewer') return null
      const scene = viewerScene(viewer.component, frame.overrides[parsed.viewerId], this.hooks.assets())
      if (!scene) return null
      const added = this.added.get(frame)
      return {
        id: sharedSceneId(scene.id, parsed.localId),
        allowed:
          instanceVisible(menu, this.hooks.assets(), parsed.viewerId, frame.overrides, added) &&
          instanceEnabled(menu, this.hooks.assets(), parsed.viewerId, frame.overrides, added) &&
          scenePieceAllows(this.hooks.assets(), scene.id, parsed.localId, frame.overrides, 'visible', added) &&
          scenePieceAllows(this.hooks.assets(), scene.id, parsed.localId, frame.overrides, 'enabled', added)
      }
    }
    const shared = parseSharedSceneId(componentId)
    if (shared) {
      const added = this.added.get(frame)
      return {
        id: componentId,
        allowed:
          this.sceneShown(frame, shared.sceneId) &&
          scenePieceAllows(this.hooks.assets(), shared.sceneId, shared.localId, frame.overrides, 'visible', added) &&
          scenePieceAllows(this.hooks.assets(), shared.sceneId, shared.localId, frame.overrides, 'enabled', added)
      }
    }
    const added = this.added.get(frame)
    return {
      id: componentId,
      allowed:
        instanceEnabled(menu, this.hooks.assets(), componentId, frame.overrides, added) &&
        instanceVisible(menu, this.hooks.assets(), componentId, frame.overrides, added)
    }
  }

  private sceneShown(frame: PlayFrame, sceneId: string): boolean {
    const menu = this.menu(frame.menuId)
    if (!menu) return false
    let shown = false
    visitPieces(menu, this.hooks.assets(), (piece) => {
      if (shown || piece.component.type !== 'sceneViewer') return
      const scene = viewerScene(piece.component, frame.overrides[piece.instanceId], this.hooks.assets())
      if (scene?.id !== sceneId) return
      if (instanceVisible(menu, this.hooks.assets(), piece.instanceId, frame.overrides, this.added.get(frame))) shown = true
    }, this.added.get(frame))
    return shown
  }

  private attachAuthoredScenes(frame: PlayFrame, menu: MenuAsset): void {
    visitPieces(menu, this.hooks.assets(), (piece) => {
      if (piece.component.type !== 'sceneViewer') return
      const scene = sceneById(this.hooks.assets(), piece.component.sceneId)
      if (scene) this.ensureScene(frame, scene)
    }, this.added.get(frame))
  }

  private ensureScene(frame: PlayFrame, scene: SceneAsset): boolean {
    const compiled = this.compiled.get(frame)
    if (!compiled || compiled.scenes.has(scene.id)) return false
    const stamp = this.sceneRuntimeStamp(scene)
    if (scene.persistent) {
      const kept = this.persistent.get(scene.id)
      if (kept && kept.stamp === stamp) {
        this.installPersistent(frame, scene, kept)
        return false
      }
      if (kept) this.dropPersistent(scene.id)
    }
    const pending = scene.persistent ? this.restored.get(scene.id) : undefined
    const restoring = pending?.stamp === stamp
    if (pending && !restoring) this.restored.delete(scene.id)
    const env = this.newEnv(compiled.menuRef)
    compiled.scenes.set(scene.id, { envRef: env, failed: false, loaded: restoring, stamp })
    this.setSelf(env, { kind: 'scene', frame, sceneId: scene.id })
    this.setParent(env, null)
    this.runSources(env, sourceFor(this.hooks.assets(), scene.scriptId), scene.script, scene.name)
    this.compilePieces(frame, scene.components, env, `scene:${scene.id}`, [scene.id], compiled.components, compiled.composites)
    if (restoring && pending && this.sceneReady) {
      this.applyRestoredScene(frame, scene.id, pending)
      this.restored.delete(scene.id)
    }
    return !restoring
  }

  private runSceneLoads(frame: PlayFrame): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    for (const sceneId of compiled.scenes.keys()) {
      const scene = sceneById(this.hooks.assets(), sceneId)
      if (scene) this.loadScene(frame, scene)
    }
  }

  private loadScene(frame: PlayFrame, scene: SceneAsset): void {
    const compiled = this.compiled.get(frame)
    const runtime = compiled?.scenes.get(scene.id)
    if (!compiled || !runtime || runtime.loaded) return
    runtime.loaded = true
    this.runCompositeLoads(frame, scene.components, `scene:${scene.id}`, [scene.id])
    this.setSelf(runtime.envRef, { kind: 'scene', frame, sceneId: scene.id })
    this.callHook(runtime.envRef, 'onLoad', `${scene.name} onLoad`)
  }

  parkPersistent(frame: PlayFrame): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    for (const [sceneId, runtime] of [...compiled.scenes]) {
      const scene = sceneById(this.hooks.assets(), sceneId)
      if (!scene?.persistent) continue
      const prefix = `scene:${sceneId}/`
      const components = new Map<string, number>()
      for (const [id, ref] of compiled.components) {
        if (!id.startsWith(prefix)) continue
        components.set(id, ref)
        compiled.components.delete(id)
      }
      const composites = new Map<string, number>()
      for (const [id, ref] of compiled.composites) {
        if (!id.startsWith(prefix)) continue
        composites.set(id, ref)
        compiled.composites.delete(id)
      }
      const compositeFailed = new Set<string>()
      const frameFailed = this.compositeFailed.get(frame)
      if (frameFailed) {
        for (const id of frameFailed) {
          if (!id.startsWith(prefix)) continue
          compositeFailed.add(id)
          frameFailed.delete(id)
        }
      }
      const overrides: SceneOverrides = {}
      for (const [key, value] of Object.entries(frame.overrides)) {
        if (key.startsWith(prefix)) overrides[key] = JSON.parse(JSON.stringify(value)) as SceneOverrides[string]
      }
      this.persistent.set(sceneId, {
        stamp: runtime.stamp,
        envRef: runtime.envRef,
        failed: runtime.failed,
        components,
        composites,
        compositeFailed,
        overrides,
        added: this.takeSceneAdded(frame, sceneId),
        proxies: this.takeSceneProxies(frame, sceneId)
      })
      compiled.scenes.delete(sceneId)
    }
  }

  forgetPersistent(): void {
    for (const sceneId of [...this.persistent.keys()]) this.dropPersistent(sceneId)
    this.restored.clear()
  }

  capturePersistent(frames: PlayFrame[]): SavedScene[] {
    const top = lua.lua_gettop(this.state)
    try {
      const saved: SavedScene[] = []
      const seen = new Set<string>()
      const take = (
        sceneId: string,
        runtime: { envRef: number; failed: boolean; stamp: string },
        components: Map<string, number>,
        composites: Map<string, number>,
        compositeFailed: Iterable<string>,
        overrides: SceneOverrides,
        added: AddedMap
      ): void => {
        if (seen.has(sceneId)) return
        const scene = sceneById(this.hooks.assets(), sceneId)
        const location = assetLocationOf(this.hooks.assets(), sceneId)
        if (!scene?.persistent || !location) return
        seen.add(sceneId)
        saved.push(this.captureScene(scene, location, runtime, components, composites, compositeFailed, overrides, added))
      }
      const active = this.modalFrame && this.compiled.has(this.modalFrame) ? this.modalFrame : null
      for (const frame of [...(active ? [...frames, active] : frames)].reverse()) {
        const compiled = this.compiled.get(frame)
        if (!compiled) continue
        for (const [sceneId, runtime] of compiled.scenes) {
          take(sceneId, runtime, compiled.components, compiled.composites, this.compositeFailed.get(frame) ?? [], frame.overrides, this.added.get(frame) ?? {})
        }
      }
      for (const [sceneId, kept] of this.persistent) {
        take(sceneId, kept, kept.components, kept.composites, kept.compositeFailed, kept.overrides, kept.added)
      }
      return saved
    } finally {
      lua.lua_settop(this.state, top)
    }
  }

  restorePersistent(scenes: SavedScene[] | undefined): void {
    this.restored.clear()
    if (!Array.isArray(scenes)) return
    for (const saved of scenes) {
      if (!saved || typeof saved.scene !== 'string' || typeof saved.stamp !== 'string') continue
      const asset = findAssetByLocation(this.hooks.assets(), saved.scene, 'scene')
      if (!asset || asset.type !== 'scene' || !asset.persistent) continue
      this.restored.set(asset.id, saved)
    }
  }

  private captureScene(
    scene: SceneAsset,
    location: string,
    runtime: { envRef: number; failed: boolean; stamp: string },
    components: Map<string, number>,
    composites: Map<string, number>,
    compositeFailed: Iterable<string>,
    overrides: SceneOverrides,
    added: AddedMap
  ): SavedScene {
    const prefix = `scene:${scene.id}/`
    const picked: SceneOverrides = {}
    for (const [key, value] of Object.entries(overrides)) {
      if (key.startsWith(prefix)) picked[key] = value
    }
    const componentEnvs: Record<string, SavedScriptEnv> = {}
    for (const [id, ref] of components) {
      if (id.startsWith(prefix)) componentEnvs[id] = this.captureScriptEnv(ref, scene.name)
    }
    const compositeEnvs: Record<string, SavedScriptEnv> = {}
    for (const [id, ref] of composites) {
      if (id.startsWith(prefix)) compositeEnvs[id] = this.captureScriptEnv(ref, scene.name)
    }
    const pieces = savedPieces(scene.id, added)
    return {
      scene: location,
      stamp: runtime.stamp,
      failed: runtime.failed,
      overrides: this.captureOverrides(picked),
      env: this.captureScriptEnv(runtime.envRef, scene.name),
      components: componentEnvs,
      composites: compositeEnvs,
      compositeFailed: [...compositeFailed].filter((id) => id.startsWith(prefix)),
      ...(pieces.length ? { added: pieces } : {})
    }
  }

  private captureScriptEnv(envRef: number, label: string): SavedScriptEnv {
    this.pushRef(envRef)
    const envIndex = lua.lua_absindex(this.state, -1)
    const values = this.readSaved(envIndex, new Set(), label)
    const upvalues: Record<string, SavedUpvalue[]> = {}
    lua.lua_pushnil(this.state)
    while (lua.lua_next(this.state, envIndex) !== 0) {
      if (lua.lua_type(this.state, -2) === lua.LUA_TSTRING && lua.lua_isfunction(this.state, -1)) {
        const name = lua.lua_tojsstring(this.state, -2)
        if (typeof name === 'string' && name !== 'self') upvalues[name] = this.captureUpvalues(-1, label)
      }
      lua.lua_pop(this.state, 1)
    }
    lua.lua_pop(this.state, 1)
    return { values: values === omitted || values === null || Array.isArray(values) ? {} : values, upvalues }
  }

  private captureUpvalues(funcIndex: number, label: string): SavedUpvalue[] {
    const abs = lua.lua_absindex(this.state, funcIndex)
    const saved: SavedUpvalue[] = []
    for (let index = 1; ; index += 1) {
      const nameBytes = lua.lua_getupvalue(this.state, abs, index) as unknown
      if (nameBytes == null) break
      const name = to_jsstring(nameBytes as never)
      if (name === '_ENV') {
        lua.lua_pop(this.state, 1)
        saved.push({ name, skip: true, value: null })
        continue
      }
      const value = this.readSaved(-1, new Set(), label)
      lua.lua_pop(this.state, 1)
      if (value === omitted) saved.push({ name, skip: true, value: null })
      else saved.push({ name, skip: false, value })
    }
    return saved
  }

  private restoreSceneState(frame: PlayFrame): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    for (const sceneId of [...compiled.scenes.keys()]) {
      const pending = this.restored.get(sceneId)
      const runtime = compiled.scenes.get(sceneId)
      if (!pending || !runtime || pending.stamp !== runtime.stamp) continue
      this.applyRestoredScene(frame, sceneId, pending)
      this.restored.delete(sceneId)
    }
  }

  private applyRestoredScene(frame: PlayFrame, sceneId: string, saved: SavedScene): void {
    const compiled = this.compiled.get(frame)
    const runtime = compiled?.scenes.get(sceneId)
    if (!compiled || !runtime) return
    const top = lua.lua_gettop(this.state)
    try {
      this.restoreAdded(frame, saved.added)
      runtime.failed = saved.failed === true
      this.restoreScriptEnv(runtime.envRef, saved.env)
      for (const [id, env] of Object.entries(saved.components ?? {})) {
        const ref = compiled.components.get(id)
        if (ref !== undefined) this.restoreScriptEnv(ref, env)
      }
      for (const [id, env] of Object.entries(saved.composites ?? {})) {
        const ref = compiled.composites.get(id)
        if (ref !== undefined) this.restoreScriptEnv(ref, env)
      }
      if (saved.compositeFailed?.length) {
        const failed = this.compositeFailed.get(frame) ?? new Set<string>()
        for (const id of saved.compositeFailed) failed.add(id)
        this.compositeFailed.set(frame, failed)
      }
      const prefix = `scene:${sceneId}/`
      for (const [key, value] of Object.entries(this.restoreOverrides(saved.overrides ?? {}))) {
        if (key.startsWith(prefix)) frame.overrides[key] = value
      }
    } finally {
      lua.lua_settop(this.state, top)
    }
  }

  private restoreScriptEnv(envRef: number, saved: SavedScriptEnv | undefined): void {
    if (!saved || typeof saved !== 'object') return
    this.pushRef(envRef)
    const envIndex = lua.lua_absindex(this.state, -1)
    const values = saved.values
    if (values && typeof values === 'object' && !Array.isArray(values) && !('$' in values)) {
      for (const [key, value] of Object.entries(values)) {
        if (key === 'self') continue
        this.pushSaved(value)
        lua.lua_setfield(this.state, envIndex, S(key))
      }
    }
    const done = new Set<unknown>()
    for (const [name, ups] of Object.entries(saved.upvalues ?? {})) {
      if (!Array.isArray(ups)) continue
      lua.lua_getfield(this.state, envIndex, S(name))
      if (!lua.lua_isfunction(this.state, -1)) {
        lua.lua_pop(this.state, 1)
        continue
      }
      const funcIndex = lua.lua_absindex(this.state, -1)
      ups.forEach((up, position) => {
        if (!up || typeof up.name !== 'string') return
        const index = position + 1
        const nameBytes = lua.lua_getupvalue(this.state, funcIndex, index) as unknown
        if (nameBytes == null) return
        const actual = to_jsstring(nameBytes as never)
        lua.lua_pop(this.state, 1)
        const id = lua.lua_upvalueid(this.state, funcIndex, index) as unknown
        if (done.has(id)) return
        done.add(id)
        if (up.skip || actual !== up.name) return
        this.pushSaved(up.value ?? null)
        lua.lua_setupvalue(this.state, funcIndex, index)
      })
      lua.lua_pop(this.state, 1)
    }
    lua.lua_pop(this.state, 1)
  }

  private adoptPersistent(frame: PlayFrame, menu: MenuAsset): void {
    visitPieces(menu, this.hooks.assets(), (piece) => {
      if (piece.component.type !== 'sceneViewer') return
      const scene = viewerScene(piece.component, frame.overrides[piece.instanceId], this.hooks.assets())
      if (scene?.persistent) this.ensureScene(frame, scene)
    }, this.added.get(frame))
  }

  private installPersistent(frame: PlayFrame, scene: SceneAsset, kept: PersistentScene): void {
    const compiled = this.compiled.get(frame)
    if (!compiled) return
    compiled.scenes.set(scene.id, { envRef: kept.envRef, failed: kept.failed, loaded: true, stamp: kept.stamp })
    for (const [id, ref] of kept.components) compiled.components.set(id, ref)
    for (const [id, ref] of kept.composites) compiled.composites.set(id, ref)
    if (kept.compositeFailed.size > 0) {
      const failed = this.compositeFailed.get(frame) ?? new Set<string>()
      for (const id of kept.compositeFailed) failed.add(id)
      this.compositeFailed.set(frame, failed)
    }
    const prefix = `scene:${scene.id}/`
    for (const [key, value] of Object.entries(kept.overrides)) {
      if (key.startsWith(prefix)) frame.overrides[key] = JSON.parse(JSON.stringify(value)) as SceneOverrides[string]
    }
    this.adoptProxies(frame, kept.proxies)
    const map = this.addedOf(frame)
    for (const [key, list] of Object.entries(kept.added)) map[key] = list
    this.retargetEnv(kept.envRef, compiled.menuRef)
    this.setSelf(kept.envRef, { kind: 'scene', frame, sceneId: scene.id })
  }

  private dropPersistent(sceneId: string): void {
    const kept = this.persistent.get(sceneId)
    this.persistent.delete(sceneId)
    if (!kept) return
    for (const slot of kept.proxies.values()) this.dropProxySlot(slot)
    for (const ref of kept.components.values()) this.unref(ref)
    for (const ref of kept.composites.values()) this.unref(ref)
    this.unref(kept.envRef)
  }

  private sceneRuntimeStamp(scene: SceneAsset): string {
    return JSON.stringify({
      persistent: scene.persistent,
      script: scene.script,
      shared: sourceFor(this.hooks.assets(), scene.scriptId),
      components: scene.components
    })
  }

  private retargetEnv(envRef: number, parentRef: number): void {
    this.pushRef(envRef)
    if (!lua.lua_getmetatable(this.state, -1)) {
      lua.lua_pop(this.state, 1)
      return
    }
    this.pushRef(parentRef)
    lua.lua_setfield(this.state, -2, S('__index'))
    lua.lua_pop(this.state, 2)
  }

  private registerKey(L: unknown): number {
    const frame = this.modalFrame ?? this.menuFrame
    if (!frame) return this.fail(L, 'No menu is open.')
    const code = lua.lua_type(L, 1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 1) : ''
    const event = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (typeof code !== 'string' || !code) return this.fail(L, 'game.registerKey expects a key, such as BTN_A.')
    if (event !== 'down' && event !== 'up') return this.fail(L, 'game.registerKey expects "down" or "up".')
    const edge: 'down' | 'up' = event
    let bindings = this.keys.get(frame)
    if (!bindings) {
      bindings = new Map()
      this.keys.set(frame, bindings)
    }
    const current = bindings.get(code) ?? {}
    if (lua.lua_type(L, 3) === lua.LUA_TNIL) {
      const previous = current[edge]
      if (previous !== undefined) this.unref(previous)
      delete current[edge]
      if (current.down === undefined && current.up === undefined) bindings.delete(code)
      if (bindings.size === 0) this.keys.delete(frame)
      return 0
    }
    if (!lua.lua_isfunction(L, 3)) return this.fail(L, 'game.registerKey expects a function.')
    const previous = current[edge]
    if (previous !== undefined) this.unref(previous)
    lua.lua_pushvalue(L, 3)
    current[edge] = lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX)
    bindings.set(code, current)
    return 0
  }

  private keyDown(L: unknown): number {
    const code = lua.lua_type(L, 1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 1) : ''
    lua.lua_pushboolean(L, !this.typing && typeof code === 'string' && code.length > 0 && this.held.has(code))
    return 1
  }

  private dropKeys(frame: PlayFrame): void {
    const bindings = this.keys.get(frame)
    if (!bindings) return
    for (const binding of bindings.values()) {
      if (binding.down !== undefined) this.unref(binding.down)
      if (binding.up !== undefined) this.unref(binding.up)
    }
    this.keys.delete(frame)
  }

  private installKeys(): void {
    for (const key of KEYS) {
      lua.lua_pushstring(this.state, S(key.code))
      lua.lua_setglobal(this.state, S(key.name))
    }
  }

  captureState(): SavedValue {
    const top = lua.lua_gettop(this.state)
    try {
      lua.lua_getglobal(this.state, S('game'))
      lua.lua_getfield(this.state, -1, S('state'))
      const value = this.readSaved(-1, new Set(), 'game.state')
      return value === omitted || value === null ? {} : value
    } finally {
      lua.lua_settop(this.state, top)
    }
  }

  restoreState(value: SavedValue): void {
    const top = lua.lua_gettop(this.state)
    try {
      lua.lua_getglobal(this.state, S('game'))
      this.pushSaved(value)
      lua.lua_setfield(this.state, -2, S('state'))
    } finally {
      lua.lua_settop(this.state, top)
    }
  }

  captureOverrides(overrides: SceneOverrides): Record<string, SavedOverride> {
    const saved: Record<string, SavedOverride> = {}
    for (const [id, override] of Object.entries(overrides)) {
      const next: SavedOverride & { pageBook?: number } = { ...override }
      if (typeof next.pageBook === 'number') {
        const path = this.books.get(next.pageBook)?.location
        delete next.pageBook
        if (path) next.pageBookPath = path
      }
      saved[id] = next
    }
    return saved
  }

  restoreOverrides(saved: Record<string, SavedOverride>): SceneOverrides {
    const overrides: SceneOverrides = {}
    for (const [id, override] of Object.entries(saved)) {
      const next: SceneOverrides[string] & { pageBookPath?: string } = { ...override }
      const path = next.pageBookPath
      delete next.pageBookPath
      if (path) next.pageBook = this.restoreBookId(path)
      overrides[id] = next
    }
    return overrides
  }

  private saveSlot(L: unknown): number {
    try {
      this.hooks.saveAuto(this.readSlot(L, 1), this.readImage(L))
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not save that slot.')
    }
  }

  private loadSlot(L: unknown): number {
    try {
      this.hooks.loadAuto(this.readSlot(L, 1))
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not load that slot.')
    }
  }

  private slotInfo(L: unknown): number {
    try {
      const info = this.hooks.autoInfo(this.readSlot(L, 1))
      if (!info) {
        lua.lua_pushnil(L)
        return 1
      }
      lua.lua_newtable(L)
      if (info.image) lua.lua_pushstring(L, S(info.image))
      else lua.lua_pushnil(L)
      lua.lua_setfield(L, -2, S('image'))
      lua.lua_pushstring(L, S(info.time))
      lua.lua_setfield(L, -2, S('time'))
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that slot.')
    }
  }

  private customSaveSlot(L: unknown): number {
    const top = lua.lua_gettop(L)
    try {
      const index = this.readSlot(L, 1)
      if (lua.lua_type(L, 2) !== lua.LUA_TTABLE || lua.lua_type(L, 3) !== lua.LUA_TTABLE) {
        throw new Error('customSaveSlot expects a table of values and a table of details.')
      }
      const data = this.readSaved(2, new Set(), 'customSaveSlot')
      const meta = this.readSaved(3, new Set(), 'customSaveSlot')
      if (data === omitted || meta === omitted) throw new Error('customSaveSlot expects a table of values and a table of details.')
      this.hooks.saveCustom(index, data, meta)
      return 0
    } catch (error) {
      lua.lua_settop(L, top)
      return this.fail(L, error instanceof Error ? error.message : 'Could not save that slot.')
    }
  }

  private customLoadSlot(L: unknown): number {
    try {
      const data = this.hooks.loadCustom(this.readSlot(L, 1))
      if (data === null) throw new Error('That save slot is empty.')
      this.pushSaved(data)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not load that slot.')
    }
  }

  private customSlotInfo(L: unknown): number {
    try {
      const meta = this.hooks.customInfo(this.readSlot(L, 1))
      if (meta === null) {
        lua.lua_pushnil(L)
        return 1
      }
      this.pushSaved(meta)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that slot.')
    }
  }

  private importSaves(): number {
    this.hooks.transferSaves('saves', 'import')
    return 0
  }

  private exportSaves(): number {
    this.hooks.transferSaves('saves', 'export')
    return 0
  }

  private importCustomSaves(): number {
    this.hooks.transferSaves('customSaves', 'import')
    return 0
  }

  private exportCustomSaves(): number {
    this.hooks.transferSaves('customSaves', 'export')
    return 0
  }

  private readSlot(L: unknown, index: number): number {
    const value = lua.lua_tonumber(L, index)
    if (typeof value !== 'number') throw new Error('A save slot starts at 1.')
    return slotNumber(value)
  }

  private readImage(L: unknown): string | null {
    const type = lua.lua_type(L, 2)
    if (lua.lua_gettop(L) < 2 || type === lua.LUA_TNIL || type === lua.LUA_TNONE) return null
    if (type !== lua.LUA_TSTRING) throw new Error('saveSlot expects an image path.')
    const path = lua.lua_tojsstring(L, 2)
    if (typeof path !== 'string' || !path) throw new Error('saveSlot expects an image path.')
    if (!findAssetByLocation(this.hooks.assets(), path, 'image')) throw new Error(`No image at "${path}".`)
    return path
  }

  private readSaved(index: number, seen: Set<unknown>, label: string): SavedValue | typeof omitted {
    const type = lua.lua_type(this.state, index)
    if (type === lua.LUA_TNIL || type === lua.LUA_TNONE) return null
    if (type === lua.LUA_TBOOLEAN) return lua.lua_toboolean(this.state, index) === true
    if (type === lua.LUA_TNUMBER) return lua.lua_tonumber(this.state, index)
    if (type === lua.LUA_TSTRING) {
      const text = lua.lua_tojsstring(this.state, index)
      return typeof text === 'string' ? text : omitted
    }
    if (type !== lua.LUA_TTABLE) return omitted
    const abs = lua.lua_absindex(this.state, index)
    const kind = this.tableKind(abs)
    if (kind === 'collection') {
      const id = this.markerNumber(abs, '__id')
      const working = this.collections.get(id)
      const path = this.collectionPaths.get(id)
      if (!working || !path) throw new Error('That collection is no longer loaded.')
      return { $: 'collection', path, changes: saveWorkingCollection(working) }
    }
    if (kind === 'book') {
      const path = this.books.get(this.markerNumber(abs, '__id'))?.location
      if (!path) throw new Error('That book is no longer loaded.')
      return { $: 'book', path }
    }
    if (kind === 'page') {
      const bookId = this.markerNumber(abs, '__book')
      const path = this.markerString(abs, '__page')
      const book = this.books.get(bookId)?.location
      if (!book || !path) throw new Error('That page is no longer loaded.')
      return { $: 'page', book, path }
    }
    if (kind === 'entry') return omitted
    if (!kind && this.objects.has(this.markerNumber(abs, '__id'))) return omitted
    const pointer = lua.lua_topointer(this.state, abs)
    if (pointer != null) {
      if (seen.has(pointer)) throw new Error(`${label} cannot contain a table that refers to itself.`)
      seen.add(pointer)
    }
    const entries: { key: string | null; index: number | null; value: SavedValue }[] = []
    lua.lua_pushnil(this.state)
    while (lua.lua_next(this.state, abs) !== 0) {
      const keyType = lua.lua_type(this.state, -2)
      let key: string | null = null
      let position: number | null = null
      if (keyType === lua.LUA_TSTRING) {
        const text = lua.lua_tojsstring(this.state, -2)
        key = typeof text === 'string' ? text : null
      } else if (keyType === lua.LUA_TNUMBER) {
        const number = lua.lua_tonumber(this.state, -2)
        if (Number.isInteger(number) && number >= 1) position = number
      }
      if (key === null && position === null) {
        lua.lua_pop(this.state, 1)
        continue
      }
      const value = this.readSaved(-1, seen, label)
      lua.lua_pop(this.state, 1)
      if (value === omitted) {
        if (position !== null) entries.push({ key: null, index: position, value: null })
        continue
      }
      entries.push({ key, index: position, value })
    }
    const indexes = entries.map((entry) => entry.index).filter((entry): entry is number => entry !== null).sort((a, b) => a - b)
    const array = entries.length > 0 && indexes.length === entries.length && indexes.every((entry, position) => entry === position + 1)
    if (array) return entries.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((entry) => entry.value)
    if (entries.length === 0) return {}
    const record: { [key: string]: SavedValue } = {}
    for (const entry of entries) record[entry.key ?? String(entry.index)] = entry.value
    return record
  }

  private pushSaved(value: SavedValue): void {
    if (value === null) {
      lua.lua_pushnil(this.state)
      return
    }
    if (typeof value === 'boolean') {
      lua.lua_pushboolean(this.state, value)
      return
    }
    if (typeof value === 'number') {
      lua.lua_pushnumber(this.state, value)
      return
    }
    if (typeof value === 'string') {
      lua.lua_pushstring(this.state, S(value))
      return
    }
    if (Array.isArray(value)) {
      lua.lua_createtable(this.state, value.length, 0)
      value.forEach((item, index) => {
        this.pushSaved(item)
        lua.lua_rawseti(this.state, -2, index + 1)
      })
      return
    }
    const record = value as { $?: unknown; path?: unknown; changes?: unknown; book?: unknown }
    const keys = Object.keys(value)
    if (record.$ === 'collection' && keys.length === 3 && typeof record.path === 'string' && typeof record.changes === 'string') {
      this.pushRestoredCollection(record.path, record.changes)
      return
    }
    if (record.$ === 'book' && keys.length === 2 && typeof record.path === 'string') {
      this.pushRestoredBook(record.path)
      return
    }
    if (record.$ === 'page' && keys.length === 3 && typeof record.book === 'string' && typeof record.path === 'string') {
      this.pushRestoredPage(record.book, record.path)
      return
    }
    lua.lua_newtable(this.state)
    for (const [key, item] of Object.entries(value)) {
      this.pushSaved(item)
      const index = Number(key)
      if (String(index) === key && Number.isInteger(index) && index >= 1) lua.lua_rawseti(this.state, -2, index)
      else lua.lua_setfield(this.state, -2, S(key))
    }
  }

  private pushRestoredCollection(path: string, changes: string): void {
    const asset = findAssetByLocation(this.hooks.assets(), path, 'collection')
    if (!asset || asset.type !== 'collection') throw new Error(`No collection at "${path}".`)
    const problem = collectionLoadError(asset)
    if (problem) throw new Error(problem)
    const id = this.nextId
    this.nextId += 1
    const working = createWorkingCollection(asset)
    loadWorkingCollection(working, changes)
    this.collections.set(id, working)
    this.collectionPaths.set(id, path)
    this.pushCollection(this.state, id)
  }

  private pushRestoredBook(path: string): number {
    const asset = findAssetByLocation(this.hooks.assets(), path, 'book')
    if (!asset || asset.type !== 'book') throw new Error(`No book at "${path}".`)
    const id = this.nextId
    this.nextId += 1
    this.books.set(id, snapshotBook(asset))
    this.pushBook(this.state, id)
    return id
  }

  private pushRestoredPage(book: string, path: string): void {
    const id = this.restoreBookId(book)
    const loaded = this.books.get(id)
    if (!loaded || !findPage(loaded, path)) throw new Error(`No page at "${path}".`)
    this.pushPage(this.state, id, path)
  }

  private restoreBookId(path: string): number {
    const asset = findAssetByLocation(this.hooks.assets(), path, 'book')
    if (!asset || asset.type !== 'book') throw new Error(`No book at "${path}".`)
    const id = this.nextId
    this.nextId += 1
    this.books.set(id, snapshotBook(asset))
    return id
  }

  private tableKind(index: number): string | null {
    if (!lua.lua_getmetatable(this.state, index)) return null
    lua.lua_getfield(this.state, -1, S('__kind'))
    const kind = lua.lua_type(this.state, -1) === lua.LUA_TSTRING ? lua.lua_tojsstring(this.state, -1) : null
    lua.lua_pop(this.state, 2)
    return typeof kind === 'string' ? kind : null
  }

  private markerNumber(index: number, field: string): number {
    if (!lua.lua_getmetatable(this.state, index)) return 0
    lua.lua_getfield(this.state, -1, S(field))
    const id = lua.lua_type(this.state, -1) === lua.LUA_TNUMBER ? lua.lua_tointeger(this.state, -1) : 0
    lua.lua_pop(this.state, 2)
    return id
  }

  private markerString(index: number, field: string): string {
    if (!lua.lua_getmetatable(this.state, index)) return ''
    lua.lua_getfield(this.state, -1, S(field))
    const text = lua.lua_type(this.state, -1) === lua.LUA_TSTRING ? lua.lua_tojsstring(this.state, -1) : ''
    lua.lua_pop(this.state, 2)
    return typeof text === 'string' ? text : ''
  }

  private gameIndex(L: unknown): number {
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (key === 'volume') {
      lua.lua_pushnumber(L, this.hooks.audio().volume)
      return 1
    }
    lua.lua_pushvalue(L, 2)
    lua.lua_rawget(L, 1)
    return 1
  }

  private gameNewIndex(L: unknown): number {
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (key === 'volume') {
      if (lua.lua_type(L, 3) !== lua.LUA_TNUMBER) return this.fail(L, 'game.volume expects a number from 0 to 1.')
      try {
        this.hooks.audio().setMaster(lua.lua_tonumber(L, 3))
      } catch (error) {
        return this.fail(L, error instanceof Error ? error.message : 'game.volume expects a number from 0 to 1.')
      }
      return 0
    }
    lua.lua_pushvalue(L, 2)
    lua.lua_pushvalue(L, 3)
    lua.lua_rawset(L, 1)
    return 0
  }

  private gameAudio(L: unknown): number {
    const name = lua.lua_type(L, 1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 1) : ''
    if (typeof name !== 'string' || !name.trim()) return this.fail(L, 'game.audio expects a name.')
    try {
      this.hooks.audio().player(name)
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'game.audio expects a name.')
    }
    lua.lua_newtable(L)
    lua.lua_newtable(L)
    lua.lua_pushstring(L, S('audio'))
    lua.lua_setfield(L, -2, S('__kind'))
    lua.lua_pushstring(L, S(name.trim()))
    lua.lua_setfield(L, -2, S('__name'))
    lua.lua_pushcfunction(L, (state: unknown) => this.audioIndex(state))
    lua.lua_setfield(L, -2, S('__index'))
    lua.lua_pushcfunction(L, (state: unknown) => this.audioNewIndex(state))
    lua.lua_setfield(L, -2, S('__newindex'))
    lua.lua_setmetatable(L, -2)
    return 1
  }

  private gamePlaySound(L: unknown): number {
    const path = lua.lua_type(L, 1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 1) : ''
    if (typeof path !== 'string' || !path) return this.fail(L, 'game.playSound expects an audio path.')
    const volume = lua.lua_gettop(L) >= 2 && lua.lua_type(L, 2) !== lua.LUA_TNIL ? lua.lua_tonumber(L, 2) : 1
    if (lua.lua_gettop(L) >= 2 && lua.lua_type(L, 2) !== lua.LUA_TNIL && lua.lua_type(L, 2) !== lua.LUA_TNUMBER) {
      return this.fail(L, 'game.playSound expects a volume from 0 to 1.')
    }
    try {
      this.hooks.audio().playSound(path, volume)
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not play that sound.')
    }
    return 0
  }

  private gameStopAudio(L: unknown): number {
    this.hooks.audio().stopAll()
    return 0
  }

  private gamePauseAudio(L: unknown): number {
    this.hooks.audio().pauseAudio()
    return 0
  }

  private gameResumeAudio(L: unknown): number {
    this.hooks.audio().resumeAudio()
    return 0
  }

  private audioName(L: unknown): string {
    const name = this.markerString(1, '__name')
    if (!name) throw new Error('That audio player is missing.')
    return name
  }

  private audioIndex(L: unknown): number {
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    try {
      const player = this.hooks.audio().player(this.audioName(L))
      if (key === 'sound') {
        if (player.sound) lua.lua_pushstring(L, S(player.sound))
        else lua.lua_pushnil(L)
        return 1
      }
      if (key === 'loop') {
        lua.lua_pushboolean(L, player.loop)
        return 1
      }
      if (key === 'volume') {
        lua.lua_pushnumber(L, player.volume)
        return 1
      }
      if (key === 'time') {
        lua.lua_pushnumber(L, player.voice?.time() ?? player.time)
        return 1
      }
      if (key === 'duration') {
        lua.lua_pushnumber(L, this.hooks.audio().playerDuration(player))
        return 1
      }
      if (key === 'playing') {
        lua.lua_pushboolean(L, player.playing)
        return 1
      }
      if (key === 'paused') {
        lua.lua_pushboolean(L, player.paused)
        return 1
      }
      if (key === 'play') {
        lua.lua_pushcfunction(L, (state: unknown) => this.audioPlay(state))
        return 1
      }
      if (key === 'pause') {
        lua.lua_pushcfunction(L, (state: unknown) => this.audioPause(state))
        return 1
      }
      if (key === 'resume') {
        lua.lua_pushcfunction(L, (state: unknown) => this.audioResume(state))
        return 1
      }
      if (key === 'stop') {
        lua.lua_pushcfunction(L, (state: unknown) => this.audioStop(state))
        return 1
      }
      if (key === 'fade') {
        lua.lua_pushcfunction(L, (state: unknown) => this.audioFade(state))
        return 1
      }
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that audio player.')
    }
    lua.lua_pushnil(L)
    return 1
  }

  private audioNewIndex(L: unknown): number {
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    try {
      const engine = this.hooks.audio()
      const player = engine.player(this.audioName(L))
      if (key === 'sound') {
        if (lua.lua_type(L, 3) === lua.LUA_TNIL) engine.setSound(player, null)
        else if (lua.lua_type(L, 3) === lua.LUA_TSTRING) engine.setSound(player, String(lua.lua_tojsstring(L, 3)))
        else return this.fail(L, 'sound expects an audio path.')
        return 0
      }
      if (key === 'loop') {
        if (lua.lua_type(L, 3) !== lua.LUA_TBOOLEAN) return this.fail(L, 'loop expects true or false.')
        engine.setPlayerLoop(player, lua.lua_toboolean(L, 3) === true)
        return 0
      }
      if (key === 'volume') {
        if (lua.lua_type(L, 3) !== lua.LUA_TNUMBER) return this.fail(L, 'volume expects a number from 0 to 1.')
        engine.setPlayerVolume(player, lua.lua_tonumber(L, 3))
        return 0
      }
      if (key === 'time') {
        if (lua.lua_type(L, 3) !== lua.LUA_TNUMBER) return this.fail(L, 'time expects a number of seconds.')
        engine.seekPlayer(player, lua.lua_tonumber(L, 3))
        return 0
      }
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not change that audio player.')
    }
    return this.fail(L, 'That audio value cannot be changed from a script.')
  }

  private audioPlay(L: unknown): number {
    try {
      const engine = this.hooks.audio()
      engine.playPlayer(engine.player(this.audioName(L)))
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not play that audio.')
    }
    return 0
  }

  private audioPause(L: unknown): number {
    try {
      const engine = this.hooks.audio()
      engine.pausePlayer(engine.player(this.audioName(L)))
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not pause that audio.')
    }
    return 0
  }

  private audioResume(L: unknown): number {
    try {
      const engine = this.hooks.audio()
      engine.resumePlayer(engine.player(this.audioName(L)))
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not resume that audio.')
    }
    return 0
  }

  private audioStop(L: unknown): number {
    try {
      const engine = this.hooks.audio()
      engine.stopPlayer(engine.player(this.audioName(L)))
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not stop that audio.')
    }
    return 0
  }

  private audioFade(L: unknown): number {
    if (lua.lua_type(L, 2) !== lua.LUA_TNUMBER) return this.fail(L, 'fade expects a volume from 0 to 1.')
    if (lua.lua_type(L, 3) !== lua.LUA_TNUMBER) return this.fail(L, 'fade expects a time in seconds.')
    try {
      const engine = this.hooks.audio()
      engine.fadePlayer(engine.player(this.audioName(L)), lua.lua_tonumber(L, 2), lua.lua_tonumber(L, 3))
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not fade that audio.')
    }
    return 0
  }

  private openMenu(L: unknown): number {
    const location = lua.lua_tojsstring(L, 1)
    if (typeof location !== 'string' || !location) return this.fail(L, 'game.openMenu expects an asset path.')
    try {
      this.hooks.openLocation(location)
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not open that menu.')
    }
    return 0
  }

  private openModal(L: unknown): number {
    const location = lua.lua_tojsstring(L, 1)
    if (typeof location !== 'string' || !location) return this.fail(L, 'game.openModal expects a menu path.')
    try {
      this.hooks.openModal(location)
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not open that modal.')
    }
    return 0
  }

  private closeModal(L: unknown): number {
    try {
      const object = this.readProxy(L, 1)
      if (!object || object.kind !== 'menu') throw new Error('A modal is required.')
      this.hooks.closeModal(object.frame)
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not close that modal.')
    }
  }

  private loadCollection(L: unknown): number {
    const location = lua.lua_tojsstring(L, 1)
    if (typeof location !== 'string' || !location) return this.fail(L, 'game.loadCollection expects a collection path.')
    try {
      const asset = findAssetByLocation(this.hooks.assets(), location, 'collection')
      if (!asset || asset.type !== 'collection') throw new Error(`No collection at "${location}".`)
      const problem = collectionLoadError(asset)
      if (problem) throw new Error(problem)
      const id = this.nextId
      this.nextId += 1
      this.collections.set(id, createWorkingCollection(asset))
      this.collectionPaths.set(id, location)
      this.pushCollection(L, id)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not load that collection.')
    }
  }

  buildPages(frame: PlayFrame): Record<string, PageDisplay> {
    const menu = this.menu(frame.menuId)
    const pages: Record<string, PageDisplay> = {}
    if (!menu) return pages
    visitPieces(menu, this.hooks.assets(), ({ instanceId, component }) => {
      if (component.type !== 'pageViewer') return
      pages[instanceId] = this.displayViewer(frame, instanceId, component)
    }, this.added.get(frame))
    return pages
  }

  private displayViewer(frame: PlayFrame, instanceId: string, component: Extract<MenuComponent, { type: 'pageViewer' }>): PageDisplay {
    const found = this.viewerContent(frame, instanceId, component)
    if (!found) return { blocks: [], missing: this.viewerMissing(frame, instanceId, component) }
    const inputs = frame.overrides[instanceId]?.pageInputs ?? {}
    const visible = new Map<string, boolean>()
    const values = new Map<string, string>()
    const self: RuntimeObject = { kind: 'component', frame, componentId: instanceId }
    for (const script of doodadScripts(found.page)) {
      const result = this.callPageFunction(script.script, script.kind === 'visible' ? 'visible' : 'value', self, script.kind === 'visible' ? 'Condition' : 'Evaluate')
      if (script.kind === 'visible') visible.set(script.id, result === true)
      else values.set(script.id, pageText(result))
    }
    for (const script of mixinScripts(found.page, this.hooks.assets())) {
      if (script.missing) {
        this.hooks.log('error', `${script.label}: That mixin is missing.`)
        values.set(script.id, '')
        continue
      }
      const result = this.callPageFunction(script.script, 'value', self, script.label, script.inputs, script.values)
      values.set(script.id, pageText(result))
    }
    const full = playDisplay(found.page, this.imageAssets(), inputs, visible, values, mixinFaces(this.hooks.assets()))
    const reveal = this.noteReveal(frame, instanceId, displayLength(full.blocks))
    if (!this.viewerProgressive(frame, instanceId)) return full
    return clipDisplay(full, reveal.shown)
  }

  private viewerMissing(frame: PlayFrame, instanceId: string, component: Extract<MenuComponent, { type: 'pageViewer' }>): string {
    const override = frame.overrides[instanceId]
    const hasBook = override?.pageBook !== undefined || (override && 'bookRef' in override ? override.bookRef : component.bookId)
    if (!hasBook) return 'Choose a book'
    if (!(override?.pagePath ?? component.pagePath)) return 'Choose a page'
    return 'Missing page'
  }

  private viewerContent(
    frame: PlayFrame,
    componentId: string,
    component: Extract<MenuComponent, { type: 'pageViewer' }>
  ): { fields: PageField[]; page: BookPage } | null {
    const override = frame.overrides[componentId]
    const loaded = override?.pageBook !== undefined ? this.books.get(override.pageBook) : undefined
    const assetBook = loaded ? null : this.viewerAssetBook(frame, componentId, component)
    const book = loaded ?? assetBook
    if (!book) return null
    const path = override?.pagePath ?? component.pagePath
    const found = path ? findPage(book, path) : null
    if (!found) return null
    return { fields: book.fields, page: found.page }
  }

  private viewerAssetBook(frame: PlayFrame, instanceId: string, component: Extract<MenuComponent, { type: 'pageViewer' }>): LoadedBook | null {
    const override = frame.overrides[instanceId]
    if (override && 'bookRef' in override) {
      if (!override.bookRef) return null
      const asset = findAssetByLocation(this.hooks.assets(), override.bookRef, 'book')
      return asset?.type === 'book' ? snapshotBook(asset) : null
    }
    const asset = component.bookId ? this.hooks.assets().find((item) => item.id === component.bookId) : undefined
    return asset?.type === 'book' ? snapshotBook(asset) : null
  }

  private imageAssets(): ImageAsset[] {
    return this.hooks.assets().flatMap((asset) => (asset.type === 'image' ? [asset] : []))
  }

  private pushBook(L: unknown, id: number): void {
    const pin = `book\0${id}`
    if (this.pushPin(L, pin)) return
    lua.lua_newtable(L)
    lua.lua_newtable(L)
    lua.lua_pushinteger(L, id)
    lua.lua_setfield(L, -2, S('__id'))
    lua.lua_pushstring(L, S('book'))
    lua.lua_setfield(L, -2, S('__kind'))
    lua.lua_pushinteger(L, id)
    lua.lua_pushcclosure(L, (state: unknown) => this.bookIndex(state), 1)
    lua.lua_setfield(L, -2, S('__index'))
    lua.lua_pushcfunction(L, (state: unknown) => this.fail(state, 'Books cannot be changed from a script.'))
    lua.lua_setfield(L, -2, S('__newindex'))
    lua.lua_setmetatable(L, -2)
    this.pinTop(L, pin)
  }

  private pushCollection(L: unknown, id: number): void {
    const pin = `collection\0${id}`
    if (this.pushPin(L, pin)) return
    this.pushLocked(L, (state) => this.collectionIndex(state), [id], 'collection', id)
    this.pinTop(L, pin)
  }

  private bookIndex(L: unknown): number {
    const id = lua.lua_tointeger(L, lua.lua_upvalueindex(1))
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (key === 'type') {
      lua.lua_pushstring(L, S('book'))
      return 1
    }
    if (key === 'path') {
      lua.lua_pushstring(L, S(this.books.get(id)?.location ?? ''))
      return 1
    }
    if (key !== 'openPage') {
      lua.lua_pushnil(L)
      return 1
    }
    lua.lua_pushinteger(L, id)
    lua.lua_pushcclosure(L, (state: unknown) => this.bookOpenPage(state), 1)
    return 1
  }

  private bookOpenPage(L: unknown): number {
    try {
      const book = this.books.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      if (!book) throw new Error('That book is no longer loaded.')
      if (lua.lua_type(L, 2) !== lua.LUA_TSTRING) throw new Error('openPage expects a chapter/page path.')
      const path = lua.lua_tojsstring(L, 2)
      if (typeof path !== 'string' || !findPage(book, path)) throw new Error(`No page at "${typeof path === 'string' ? path : ''}".`)
      this.pushPage(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)), path)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not open that page.')
    }
  }

  private pushPage(L: unknown, bookId: number, path: string): void {
    const pin = `page\0${bookId}\0${path}`
    if (this.pushPin(L, pin)) return
    lua.lua_newtable(L)
    lua.lua_newtable(L)
    lua.lua_pushinteger(L, bookId)
    lua.lua_setfield(L, -2, S('__book'))
    lua.lua_pushstring(L, S(path))
    lua.lua_setfield(L, -2, S('__page'))
    lua.lua_pushstring(L, S('page'))
    lua.lua_setfield(L, -2, S('__kind'))
    lua.lua_pushinteger(L, bookId)
    lua.lua_pushstring(L, S(path))
    lua.lua_pushcclosure(L, (state: unknown) => this.pageIndex(state), 2)
    lua.lua_setfield(L, -2, S('__index'))
    lua.lua_pushcfunction(L, (state: unknown) => this.fail(state, 'Books cannot be changed from a script.'))
    lua.lua_setfield(L, -2, S('__newindex'))
    lua.lua_setmetatable(L, -2)
    this.pinTop(L, pin)
  }

  private pageIndex(L: unknown): number {
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (key === 'type') {
      lua.lua_pushstring(L, S('page'))
      return 1
    }
    if (key === 'path') {
      lua.lua_pushvalue(L, lua.lua_upvalueindex(2))
      return 1
    }
    if (key !== 'get') {
      lua.lua_pushnil(L)
      return 1
    }
    lua.lua_pushvalue(L, lua.lua_upvalueindex(1))
    lua.lua_pushvalue(L, lua.lua_upvalueindex(2))
    lua.lua_pushcclosure(L, (state: unknown) => this.pageGet(state), 2)
    return 1
  }

  private pageGet(L: unknown): number {
    try {
      const book = this.books.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      const path = lua.lua_tojsstring(L, lua.lua_upvalueindex(2))
      const found = book && typeof path === 'string' ? findPage(book, path) : null
      if (!book || !found) throw new Error('That page is no longer loaded.')
      const fieldName = this.readFieldName(L, 2)
      const field = book.fields.find((item) => item.name === fieldName)
      if (!field) throw new Error(`No field "${fieldName}".`)
      this.pushPageField(L, field, found.page)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that field.')
    }
  }

  private pushPageField(L: unknown, field: PageField, page: BookPage): void {
    const value = pageFieldValue(field, page)
    if (field.type !== 'bookPage') {
      this.pushValue(L, value)
      return
    }
    const ref = typeof value === 'string' ? decodeBookPage(value) : null
    if (!ref?.book || !ref.page) {
      lua.lua_pushstring(L, S(''))
      return
    }
    lua.lua_newtable(L)
    lua.lua_pushstring(L, S(ref.book))
    lua.lua_setfield(L, -2, S('book'))
    lua.lua_pushstring(L, S(ref.page))
    lua.lua_setfield(L, -2, S('page'))
  }

  private readBookPageValue(L: unknown, index: number): { book: string; page: string } {
    if (lua.lua_type(L, index) !== lua.LUA_TTABLE) throw new Error('load expects a book and a page.')
    const abs = lua.lua_absindex(L, index)
    lua.lua_getfield(L, abs, S('book'))
    const book = lua.lua_type(L, -1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, -1) : ''
    lua.lua_pop(L, 1)
    lua.lua_getfield(L, abs, S('page'))
    const page = lua.lua_type(L, -1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, -1) : ''
    lua.lua_pop(L, 1)
    if (typeof book !== 'string' || !book || typeof page !== 'string' || !page) throw new Error('load expects a book and a page.')
    return { book, page }
  }

  private isBookValue(L: unknown, index: number): boolean {
    if (lua.lua_type(L, index) !== lua.LUA_TTABLE || !lua.lua_getmetatable(L, index)) return false
    lua.lua_getfield(L, -1, S('__kind'))
    const kind = lua.lua_type(L, -1) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, -1) : ''
    lua.lua_pop(L, 2)
    return kind === 'book'
  }

  private showLoadedPage(object: { frame: PlayFrame; componentId: string }, bookId: number, path: string): void {
    const current = { ...(object.frame.overrides[object.componentId] ?? {}) }
    current.pageBook = bookId
    current.pagePath = path
    current.pageInputs = {}
    delete current.bookRef
    object.frame.overrides[object.componentId] = current
    this.runPageLoad(object.frame, object.componentId)
    this.hooks.changed()
  }

  private wholeArg(L: unknown, index: number, label: string): number {
    const value = lua.lua_tonumber(L, index)
    if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${label} expects a whole number.`)
    return value
  }

  private pathArg(L: unknown, index: number, label: string): string {
    if (lua.lua_type(L, index) !== lua.LUA_TSTRING) throw new Error(`${label} expects a tileset path.`)
    const value = lua.lua_tojsstring(L, index)
    if (typeof value !== 'string' || !value) throw new Error(`${label} expects a tileset path.`)
    return value
  }

  private requireTileset(path: string) {
    const tileset = findAssetByLocation(this.hooks.assets(), path, 'tileset')
    if (!tileset || tileset.type !== 'tileset') throw new Error(`No tileset at "${path}".`)
    const image = imageForTileset(tileset, this.hooks.assets())
    return { tileset, image }
  }

  private tileSet(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      const component = object?.kind === 'component' ? this.component(object) : null
      if (!object || object.kind !== 'component' || component?.type !== 'tile') throw new Error('setTile expects a tile.')
      const path = this.pathArg(L, 2, 'setTile')
      const tileX = this.wholeArg(L, 3, 'setTile')
      const tileY = this.wholeArg(L, 4, 'setTile')
      const { tileset, image } = this.requireTileset(path)
      if (!indexInTileset(tileset, image, tileX, tileY)) throw new Error('That tile is outside the tileset.')
      const current = { ...(object.frame.overrides[object.componentId] ?? {}) }
      current.tilesetRef = path
      current.tileX = tileX
      current.tileY = tileY
      object.frame.overrides[object.componentId] = current
      this.hooks.changed()
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not set that tile.')
    }
  }

  private tilemapGet(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      const component = object?.kind === 'component' ? this.component(object) : null
      if (!object || object.kind !== 'component' || component?.type !== 'tilemap') throw new Error('getTile expects a tilemap.')
      const x = this.wholeArg(L, 2, 'getTile')
      const y = this.wholeArg(L, 3, 'getTile')
      const override = object.frame.overrides[object.componentId]
      const grid = tilemapCellSize(component, this.hooks.assets())
      const span = componentSpan(component, override)
      const size = mapSize(span.width, span.height, grid.tileWidth, grid.tileHeight)
      if (x < 0 || y < 0 || x >= size.cols || y >= size.rows) {
        lua.lua_pushnil(L)
        return 1
      }
      const cell = readCell(override?.cells ?? component.cells, x, y)
      const tileset = cell ? tilesetById(this.hooks.assets(), cell.tilesetId) : null
      if (!cell || !tileset) {
        lua.lua_pushnil(L)
        return 1
      }
      const path = assetLocationOf(this.hooks.assets(), tileset.id)
      if (!path) {
        lua.lua_pushnil(L)
        return 1
      }
      lua.lua_pushstring(L, S(path))
      lua.lua_pushinteger(L, cell.tileX)
      lua.lua_pushinteger(L, cell.tileY)
      return 3
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that tile.')
    }
  }

  private tilemapSet(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      const component = object?.kind === 'component' ? this.component(object) : null
      if (!object || object.kind !== 'component' || component?.type !== 'tilemap') throw new Error('setTile expects a tilemap.')
      const x = this.wholeArg(L, 2, 'setTile')
      const y = this.wholeArg(L, 3, 'setTile')
      const path = this.pathArg(L, 4, 'setTile')
      const tileX = this.wholeArg(L, 5, 'setTile')
      const tileY = this.wholeArg(L, 6, 'setTile')
      const override = object.frame.overrides[object.componentId]
      const { tileset, image } = this.requireTileset(path)
      const grid = tilemapCellSize(component, this.hooks.assets())
      const span = componentSpan(component, override)
      const size = mapSize(span.width, span.height, grid.tileWidth, grid.tileHeight)
      if (x < 0 || y < 0 || x >= size.cols || y >= size.rows) throw new Error('That cell is outside the tilemap.')
      if (!indexInTileset(tileset, image, tileX, tileY)) throw new Error('That tile is outside the tileset.')
      const current = { ...(override ?? {}) }
      current.cells = paintCell(current.cells ?? component.cells.map((cell) => ({ ...cell })), x, y, tileset.id, tileX, tileY)
      object.frame.overrides[object.componentId] = current
      this.hooks.changed()
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not paint that tile.')
    }
  }

  private collisionWith(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      const component = object?.kind === 'component' ? this.component(object) : null
      if (!object || object.kind !== 'component' || component?.type !== 'collider') throw new Error('collisionWith is for a collider.')
      const tags = this.tagArg(L, 2, 'collisionWith')
      const hits = overlapping(this.collidersFor(object.frame, object.componentId), object.componentId, tags)
      return this.pushHits(L, object.frame, hits)
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not check that collision.')
    }
  }

  private collisionAt(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      if (!object || (object.kind !== 'menu' && object.kind !== 'scene' && object.kind !== 'composite')) {
        throw new Error('collisionAt is for a menu, a scene, or a composite.')
      }
      const x = this.numberArg(L, 2, 'x')
      const y = this.numberArg(L, 3, 'y')
      const tags = this.tagArg(L, 4, 'collisionAt')
      const world = object.kind === 'menu'
        ? this.menuColliders(object.frame)
        : object.kind === 'scene'
          ? this.sceneColliders(object.frame, object.sceneId)
          : this.compositeColliders(object.frame, object.instanceId)
      return this.pushHits(L, object.frame, containingPoint(world, x, y, tags))
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not check that point.')
    }
  }

  private collidersFor(frame: PlayFrame, id: string): WorldCollider[] {
    const shared = parseSharedSceneId(id)
    return shared ? this.sceneColliders(frame, shared.sceneId) : this.menuColliders(frame)
  }

  private menuColliders(frame: PlayFrame): WorldCollider[] {
    const menu = this.menu(frame.menuId)
    if (!menu) return []
    return canvasColliders({
      components: menu.components,
      width: menu.width,
      height: menu.height,
      assets: this.hooks.assets(),
      overrides: frame.overrides,
      prefix: '',
      added: this.added.get(frame)
    })
  }

  private compositeColliders(frame: PlayFrame, id: string): WorldCollider[] {
    const asset = this.compositeAsset(frame, id)
    const menu = this.menu(frame.menuId)
    const piece = menu ? resolvePiece(menu, this.hooks.assets(), id, this.added.get(frame)) : null
    if (!asset || (piece && !readEnabled(piece.component, frame.overrides[id]))) return []
    return canvasColliders({
      components: asset.components,
      width: asset.width,
      height: asset.height,
      assets: this.hooks.assets(),
      overrides: frame.overrides,
      prefix: id,
      added: this.added.get(frame)
    })
  }

  private sceneColliders(frame: PlayFrame, sceneId: string): WorldCollider[] {
    const scene = sceneById(this.hooks.assets(), sceneId)
    if (!scene) return []
    return canvasColliders({
      components: scene.components,
      width: scene.width,
      height: scene.height,
      assets: this.hooks.assets(),
      overrides: frame.overrides,
      prefix: `scene:${scene.id}`,
      added: this.added.get(frame)
    })
  }

  private pushHits(L: unknown, frame: PlayFrame, hits: WorldCollider[]): number {
    lua.lua_createtable(L, hits.length, 0)
    hits.forEach((hit, index) => {
      lua.lua_createtable(L, 0, 3)
      this.pushPiece(frame, hit.id, hit.component)
      lua.lua_setfield(L, -2, S('collider'))
      lua.lua_pushnumber(L, hit.x)
      lua.lua_setfield(L, -2, S('x'))
      lua.lua_pushnumber(L, hit.y)
      lua.lua_setfield(L, -2, S('y'))
      lua.lua_rawseti(L, -2, index + 1)
    })
    return 1
  }

  private numberArg(L: unknown, index: number, label: string): number {
    if (lua.lua_type(L, index) !== lua.LUA_TNUMBER) throw new Error(`${label} expects a number.`)
    const value = lua.lua_tonumber(L, index)
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} expects a number.`)
    return value
  }

  private tagArg(L: unknown, index: number, label: string): string[] {
    if (lua.lua_type(L, index) !== lua.LUA_TTABLE) throw new Error(`${label} expects a list of tags.`)
    try {
      return this.readStringList(L, index)
    } catch {
      throw new Error(`${label} expects a list of tags.`)
    }
  }

  private viewerLoad(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      if (!object || object.kind !== 'component') throw new Error('load expects a page viewer.')
      const component = this.component(object)
      if (component?.type !== 'pageViewer') throw new Error('load expects a page viewer.')
      let bookId: number
      let path: string
      if (this.isBookValue(L, 2)) {
        bookId = this.readBookId(L, 2)
        if (lua.lua_type(L, 3) !== lua.LUA_TSTRING) throw new Error('load expects a chapter/page path.')
        const page = lua.lua_tojsstring(L, 3)
        path = typeof page === 'string' ? page : ''
      } else if (lua.lua_type(L, 2) === lua.LUA_TSTRING) {
        const location = lua.lua_tojsstring(L, 2)
        if (typeof location !== 'string' || !location) throw new Error('load expects a book path.')
        if (lua.lua_type(L, 3) !== lua.LUA_TSTRING) throw new Error('load expects a chapter/page path.')
        const page = lua.lua_tojsstring(L, 3)
        path = typeof page === 'string' ? page : ''
        bookId = this.restoreBookId(location)
      } else {
        const ref = this.readBookPageValue(L, 2)
        bookId = this.restoreBookId(ref.book)
        path = ref.page
      }
      const book = this.books.get(bookId)
      if (!book) throw new Error('That book is no longer loaded.')
      if (!path || !findPage(book, path)) throw new Error(`No page at "${path}".`)
      this.showLoadedPage(object, bookId, path)
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not load that page.')
    }
  }

  private viewerGet(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      if (!object || object.kind !== 'component') throw new Error('No page is loaded.')
      const component = this.component(object)
      if (component?.type !== 'pageViewer') throw new Error('No page is loaded.')
      const found = this.viewerContent(object.frame, object.componentId, component)
      if (!found) throw new Error('No page is loaded.')
      const fieldName = this.readFieldName(L, 2)
      const field = found.fields.find((item) => item.name === fieldName)
      if (!field) throw new Error(`No field "${fieldName}".`)
      this.pushPageField(L, field, found.page)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that field.')
    }
  }

  private viewerGetInput(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      if (!object || object.kind !== 'component') throw new Error('No page is loaded.')
      const component = this.component(object)
      if (component?.type !== 'pageViewer') throw new Error('No page is loaded.')
      const found = this.viewerContent(object.frame, object.componentId, component)
      if (!found) throw new Error('No page is loaded.')
      const key = this.readFieldName(L, 2)
      const value = inputValue(found.page, key, object.frame.overrides[object.componentId]?.pageInputs ?? {})
      if (value === null) throw new Error(`No input "${key}".`)
      this.pushValue(L, value)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that input.')
    }
  }

  private readBookId(L: unknown, index: number): number {
    if (lua.lua_type(L, index) !== lua.LUA_TTABLE || !lua.lua_getmetatable(L, index)) throw new Error('A book is required.')
    lua.lua_getfield(L, -1, S('__id'))
    const id = lua.lua_type(L, -1) === lua.LUA_TNUMBER ? lua.lua_tointeger(L, -1) : 0
    lua.lua_pop(L, 2)
    if (!this.books.has(id)) throw new Error('A book is required.')
    return id
  }

  private callPageFunction(
    source: string,
    name: string,
    self: RuntimeObject,
    label: string,
    inputs: readonly string[] = [],
    values: Record<string, string> = {}
  ): ScriptValue | undefined {
    const top = lua.lua_gettop(this.state)
    const env = this.newEnv(null)
    try {
      this.setSelf(env, self)
      this.runChunk(source, label, env)
      this.bindMixinInputs(env, inputs, values)
      this.pushRef(env)
      lua.lua_pushstring(this.state, S(name))
      lua.lua_rawget(this.state, -2)
      if (!lua.lua_isfunction(this.state, -1)) {
        this.hooks.log('error', `${label}: ${name}() is missing.`)
        return undefined
      }
      lua.lua_remove(this.state, -2)
      if (lua.lua_pcall(this.state, 0, 1, 0) !== lua.LUA_OK) {
        this.hooks.log('error', `${label}: ${this.errorText()}`)
        return undefined
      }
      try {
        return this.readValue(this.state, -1)
      } catch (error) {
        this.hooks.log('error', `${label}: ${error instanceof Error ? error.message : 'A string is required.'}`)
        return undefined
      }
    } catch (error) {
      this.hooks.log('error', `${label}: ${error instanceof Error ? error.message : 'Script error'}`)
      return undefined
    } finally {
      lua.lua_settop(this.state, top)
      this.unref(env)
    }
  }

  private bindMixinInputs(env: number, inputs: readonly string[], values: Record<string, string>): void {
    if (inputs.length === 0) return
    this.pushRef(env)
    for (const name of inputs) {
      lua.lua_pushstring(this.state, S(values[name] ?? ''))
      lua.lua_setfield(this.state, -2, S(name))
    }
    lua.lua_pop(this.state, 1)
  }

  private collectionIndex(L: unknown): number {
    const id = lua.lua_tointeger(L, lua.lua_upvalueindex(1))
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (key === 'type') {
      lua.lua_pushstring(L, S('collection'))
      return 1
    }
    if (key === 'path') {
      lua.lua_pushstring(L, S(this.collectionPaths.get(id) ?? ''))
      return 1
    }
    const method =
      key === 'get'
        ? this.collectionGet
        : key === 'find'
          ? this.collectionFind
          : key === 'set'
            ? this.collectionSet
            : key === 'add'
              ? this.collectionAdd
              : key === 'remove'
                ? this.collectionRemove
                : key === 'save'
                  ? this.collectionSave
                  : key === 'load'
                    ? this.collectionLoad
                    : null
    if (!method) {
      lua.lua_pushnil(L)
      return 1
    }
    lua.lua_pushinteger(L, id)
    lua.lua_pushcclosure(L, (state: unknown) => method.call(this, state), 1)
    return 1
  }

  private collectionGet(L: unknown): number {
    const working = this.collections.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    const key = working ? this.lookupValue(L, 2) : null
    const entry = working && key !== null ? findWorkingEntry(working, key) : null
    if (!working || !entry) {
      lua.lua_pushnil(L)
      return 1
    }
    this.pushEntry(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)), entry.uid)
    return 1
  }

  private collectionFind(L: unknown): number {
    const id = lua.lua_tointeger(L, lua.lua_upvalueindex(1))
    const working = this.collections.get(id)
    if (!working) {
      lua.lua_createtable(L, 0, 0)
      return 1
    }
    if (lua.lua_type(L, 2) !== lua.LUA_TSTRING) return this.fail(L, 'find expects a field name.')
    const fieldName = lua.lua_tojsstring(L, 2)
    const field = typeof fieldName === 'string' ? working.fields.find((item) => item.name === fieldName) : null
    if (!field || typeof fieldName !== 'string') return this.fail(L, `No field "${typeof fieldName === 'string' ? fieldName : ''}".`)
    const value = this.lookupValue(L, 3)
    const matches = value === null ? [] : working.entries.filter((entry) => !entry.removed && workingFieldValue(working, entry, field.name) === value)
    lua.lua_createtable(L, matches.length, 0)
    matches.forEach((entry, index) => {
      this.pushEntry(L, id, entry.uid)
      lua.lua_rawseti(L, -2, index + 1)
    })
    return 1
  }

  private collectionSet(L: unknown): number {
    try {
      const working = this.requireWorking(L)
      const key = this.readScalar(L, 2)
      const fieldName = this.readFieldName(L, 3)
      const entry = findWorkingEntry(working, key)
      if (!entry) throw new Error('No entry for that master key.')
      const field = working.fields.find((item) => item.name === fieldName)
      if (!field) throw new Error(`No field "${fieldName}".`)
      if (field.id === working.masterKeyId) throw new Error('The master key cannot be changed.')
      setWorkingField(working, entry, fieldName, this.readFieldValue(L, 4, field))
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not set that value.')
    }
  }

  private collectionAdd(L: unknown): number {
    try {
      const working = this.requireWorking(L)
      const entry = addWorkingEntry(working, this.readScalar(L, 2))
      this.pushEntry(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)), entry.uid)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not add that entry.')
    }
  }

  private collectionRemove(L: unknown): number {
    try {
      removeWorkingEntryByKey(this.requireWorking(L), this.readScalar(L, 2))
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not remove that entry.')
    }
  }

  private collectionSave(L: unknown): number {
    try {
      this.pushValue(L, saveWorkingCollection(this.requireWorking(L)))
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not save that collection.')
    }
  }

  private collectionLoad(L: unknown): number {
    try {
      const id = lua.lua_tointeger(L, lua.lua_upvalueindex(1))
      const working = this.collections.get(id)
      if (!working) throw new Error('That collection is no longer loaded.')
      if (lua.lua_type(L, 2) !== lua.LUA_TSTRING) throw new Error('load expects a save string.')
      const saved = lua.lua_tojsstring(L, 2)
      if (typeof saved !== 'string') throw new Error('load expects a save string.')
      loadWorkingCollection(working, saved)
      this.dropStaleEntries(id)
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not load that save.')
    }
  }

  private entryIndex(L: unknown): number {
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    const method = key === 'get' ? this.entryGet : key === 'set' ? this.entrySet : key === 'remove' ? this.entryRemove : null
    if (!method) {
      lua.lua_pushnil(L)
      return 1
    }
    lua.lua_pushvalue(L, lua.lua_upvalueindex(1))
    lua.lua_pushvalue(L, lua.lua_upvalueindex(2))
    lua.lua_pushcclosure(L, (state: unknown) => method.call(this, state), 2)
    return 1
  }

  private entryGet(L: unknown): number {
    try {
      const { working, entry } = this.entryFrom(L)
      const fieldName = this.readFieldName(L, 2)
      this.pushValue(L, workingFieldValue(working, entry, fieldName))
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not read that field.')
    }
  }

  private entrySet(L: unknown): number {
    try {
      const { working, entry } = this.entryFrom(L)
      const fieldName = this.readFieldName(L, 2)
      const field = working.fields.find((item) => item.name === fieldName)
      if (!field) throw new Error(`No field "${fieldName}".`)
      if (field.id === working.masterKeyId) throw new Error('The master key cannot be changed.')
      setWorkingField(working, entry, fieldName, this.readFieldValue(L, 3, field))
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not set that value.')
    }
  }

  private entryRemove(L: unknown): number {
    try {
      const { entry } = this.entryFrom(L)
      removeWorkingEntry(entry)
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not remove that entry.')
    }
  }

  private requireWorking(L: unknown): WorkingCollection {
    const working = this.collections.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    if (!working) throw new Error('That collection is no longer loaded.')
    return working
  }

  private entryFrom(L: unknown): { working: WorkingCollection; entry: WorkingEntry } {
    const working = this.requireWorking(L)
    const entry = working.entries.find((item) => item.uid === lua.lua_tointeger(L, lua.lua_upvalueindex(2)))
    if (!entry || entry.removed) throw new Error('That entry has been removed.')
    return { working, entry }
  }

  private pushEntry(L: unknown, collectionId: number, uid: number): void {
    const pin = `entry\0${collectionId}\0${uid}`
    if (this.pushPin(L, pin)) return
    this.pushLocked(L, (state) => this.entryIndex(state), [collectionId, uid], 'entry')
    this.pinTop(L, pin)
  }

  private readFieldName(L: unknown, index: number): string {
    if (lua.lua_type(L, index) !== lua.LUA_TSTRING) throw new Error('A field name is required.')
    const name = lua.lua_tojsstring(L, index)
    if (typeof name !== 'string') throw new Error('A field name is required.')
    return name
  }

  private readFieldValue(L: unknown, index: number, field: { name: string; type: 'text' | 'boolean' }): CollectionScalar {
    const type = lua.lua_type(L, index)
    if (field.type === 'boolean') {
      if (type !== lua.LUA_TBOOLEAN) throw new Error(`${field.name} expects true or false.`)
      return lua.lua_toboolean(L, index) === true
    }
    if (type !== lua.LUA_TSTRING) throw new Error(`${field.name} expects text.`)
    const text = lua.lua_tojsstring(L, index)
    if (typeof text !== 'string') throw new Error(`${field.name} expects text.`)
    return text
  }

  private readScalar(L: unknown, index: number): CollectionScalar {
    const type = lua.lua_type(L, index)
    if (type === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, index) === true
    if (type === lua.LUA_TSTRING) {
      const text = lua.lua_tojsstring(L, index)
      if (typeof text === 'string') return text
    }
    throw new Error('Collection values are text or true or false.')
  }

  private lookupValue(L: unknown, index: number): string | boolean | null {
    const type = lua.lua_type(L, index)
    if (type === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, index) === true
    if (type === lua.LUA_TSTRING) {
      const text = lua.lua_tojsstring(L, index)
      return typeof text === 'string' ? text : null
    }
    return null
  }

  private pushLocked(L: unknown, index: (state: unknown) => number, upvalues: number[], kind: string, id?: number): void {
    lua.lua_newtable(L)
    lua.lua_newtable(L)
    for (const value of upvalues) lua.lua_pushinteger(L, value)
    lua.lua_pushcclosure(L, index, upvalues.length)
    lua.lua_setfield(L, -2, S('__index'))
    lua.lua_pushcfunction(L, (state: unknown) => this.fail(state, kind === 'collection' ? 'Collections cannot be changed from a script.' : 'That value cannot be changed from a script.'))
    lua.lua_setfield(L, -2, S('__newindex'))
    lua.lua_pushstring(L, S(kind))
    lua.lua_setfield(L, -2, S('__kind'))
    if (id !== undefined) {
      lua.lua_pushinteger(L, id)
      lua.lua_setfield(L, -2, S('__id'))
    }
    lua.lua_setmetatable(L, -2)
  }

  private newEnv(parentRef: number | null): number {
    lua.lua_newtable(this.state)
    lua.lua_newtable(this.state)
    if (parentRef === null) lua.lua_pushglobaltable(this.state)
    else this.pushRef(parentRef)
    lua.lua_setfield(this.state, -2, S('__index'))
    lua.lua_setmetatable(this.state, -2)
    return lauxlib.luaL_ref(this.state, lua.LUA_REGISTRYINDEX)
  }

  private pushRawField(envRef: number, key: string): boolean {
    this.pushRef(envRef)
    lua.lua_pushstring(this.state, S(key))
    lua.lua_rawget(this.state, -2)
    lua.lua_remove(this.state, -2)
    if (lua.lua_isnil(this.state, -1)) {
      lua.lua_pop(this.state, 1)
      return false
    }
    return true
  }

  private writeEnvField(envRef: number, key: string): void {
    this.pushRef(envRef)
    lua.lua_pushvalue(this.state, 3)
    lua.lua_setfield(this.state, -2, S(key))
    lua.lua_pop(this.state, 1)
  }

  private pushRef(ref: number): void {
    lua.lua_rawgeti(this.state, lua.LUA_REGISTRYINDEX, ref)
  }

  private unref(ref: number): void {
    lauxlib.luaL_unref(this.state, lua.LUA_REGISTRYINDEX, ref)
  }

  private setCurrentMenu(object: RuntimeObject | null): void {
    this.menuFrame = object?.kind === 'menu' ? object.frame : null
    lua.lua_getglobal(this.state, S('game'))
    if (object) this.pushProxy(object)
    else lua.lua_pushnil(this.state)
    lua.lua_setfield(this.state, -2, S('currentMenu'))
    lua.lua_pop(this.state, 1)
  }

  private setCurrentModal(object: RuntimeObject | null): void {
    this.modalFrame = object?.kind === 'menu' ? object.frame : null
    lua.lua_getglobal(this.state, S('game'))
    if (object) this.pushProxy(object)
    else lua.lua_pushnil(this.state)
    lua.lua_setfield(this.state, -2, S('currentModal'))
    lua.lua_pop(this.state, 1)
  }

  private readProxy(L: unknown, index: number): RuntimeObject | null {
    if (lua.lua_type(L, index) !== lua.LUA_TTABLE || !lua.lua_getmetatable(L, index)) return null
    lua.lua_getfield(L, -1, S('__id'))
    const id = lua.lua_type(L, -1) === lua.LUA_TNUMBER ? lua.lua_tointeger(L, -1) : 0
    lua.lua_pop(L, 2)
    return this.objects.get(id) ?? null
  }

  private refreshProperties(frame: PlayFrame): void {
    const menu = this.menu(frame.menuId)
    const compiled = this.compiled.get(frame)
    if (!menu || !compiled) return
    this.bindTree(menu.components, '', [], compiled)
    for (const sceneId of compiled.scenes.keys()) {
      const scene = sceneById(this.hooks.assets(), sceneId)
      if (scene) this.bindTree(scene.components, `scene:${sceneId}`, [sceneId], compiled)
    }
  }

  private bindTree(components: MenuComponent[], parent: string, stack: string[], compiled: CompiledMenu): void {
    for (const component of directPieces(components)) {
      const id = parent ? `${parent}/${component.id}` : component.id
      if (component.type === 'composite' && component.compositeId && !stack.includes(component.compositeId)) {
        const asset = compositeById(this.hooks.assets(), component.compositeId)
        const env = compiled.composites.get(id)
        if (env !== undefined && asset) this.bindProperties(env, component, asset)
        if (asset) this.bindTree(asset.components, id, [...stack, asset.id], compiled)
        continue
      }
      if (component.type === 'composite') continue
      const env = compiled.components.get(id)
      if (env !== undefined) this.bindProperties(env, component, null)
    }
  }

  private bindProperties(envRef: number, component: MenuComponent, asset: CompositeAsset | null): void {
    const shared = asset ? sourceFor(this.hooks.assets(), asset.scriptId) : sourceFor(this.hooks.assets(), component.scriptId)
    const local = asset ? asset.script : component.script
    const values = component.properties ?? {}
    for (const property of componentProperties(shared, local)) {
      this.pushRef(envRef)
      this.pushScriptProperty(property.type, values[property.name])
      lua.lua_setfield(this.state, -2, S(property.name))
      lua.lua_pop(this.state, 1)
    }
  }

  private pushScriptProperty(type: ScriptPropertyType, value: string | boolean | number | undefined): void {
    if (type === 'boolean') {
      lua.lua_pushboolean(this.state, value === true)
      return
    }
    if (type === 'integer' || type === 'float') {
      const number = scriptPropertyNumber(value, type === 'integer')
      if (type === 'integer') lua.lua_pushinteger(this.state, number)
      else lua.lua_pushnumber(this.state, number)
      return
    }
    if (type === 'bookPage') {
      const ref = typeof value === 'string' ? decodeBookPage(value) : null
      if (!ref?.book || !ref.page) {
        lua.lua_pushstring(this.state, S(''))
        return
      }
      lua.lua_newtable(this.state)
      lua.lua_pushstring(this.state, S(ref.book))
      lua.lua_setfield(this.state, -2, S('book'))
      lua.lua_pushstring(this.state, S(ref.page))
      lua.lua_setfield(this.state, -2, S('page'))
      return
    }
    lua.lua_pushstring(this.state, S(typeof value === 'string' ? value : ''))
  }

  private setSelf(envRef: number, object: RuntimeObject): void {
    this.pushRef(envRef)
    this.pushProxy(object)
    lua.lua_setfield(this.state, -2, S('self'))
    lua.lua_pop(this.state, 1)
  }

  private setParent(envRef: number, object: RuntimeObject | null): void {
    this.pushRef(envRef)
    if (object) this.pushProxy(object)
    else lua.lua_pushnil(this.state)
    lua.lua_setfield(this.state, -2, S('parent'))
    lua.lua_pop(this.state, 1)
  }

  private containerObject(frame: PlayFrame, parent: string): RuntimeObject {
    if (!parent) return { kind: 'menu', frame }
    const sceneRoot = parent.startsWith('scene:') ? parent.slice('scene:'.length) : ''
    if (sceneRoot && !sceneRoot.includes('/')) return { kind: 'scene', frame, sceneId: sceneRoot }
    const menu = this.menu(frame.menuId)
    const piece = menu ? resolvePiece(menu, this.hooks.assets(), parent, this.added.get(frame)) : null
    if (piece && isFrame(piece.component)) return { kind: 'frame', frame, instanceId: parent }
    return { kind: 'composite', frame, instanceId: parent }
  }

  private pushProxy(object: RuntimeObject): void {
    const key = proxyKey(object)
    const existing = this.proxies.get(object.frame)?.get(key)
    if (existing) {
      lua.lua_rawgeti(this.state, lua.LUA_REGISTRYINDEX, existing.ref)
      return
    }
    const id = this.nextId
    this.nextId += 1
    this.objects.set(id, object)
    lua.lua_newtable(this.state)
    lua.lua_newtable(this.state)
    lua.lua_pushinteger(this.state, id)
    lua.lua_pushcclosure(this.state, (L: unknown) => this.indexProxy(L), 1)
    lua.lua_setfield(this.state, -2, S('__index'))
    lua.lua_pushinteger(this.state, id)
    lua.lua_pushcclosure(this.state, (L: unknown) => this.newIndexProxy(L), 1)
    lua.lua_setfield(this.state, -2, S('__newindex'))
    lua.lua_pushinteger(this.state, id)
    lua.lua_setfield(this.state, -2, S('__id'))
    lua.lua_setmetatable(this.state, -2)
    lua.lua_pushvalue(this.state, -1)
    const ref = lauxlib.luaL_ref(this.state, lua.LUA_REGISTRYINDEX)
    let map = this.proxies.get(object.frame)
    if (!map) {
      map = new Map()
      this.proxies.set(object.frame, map)
    }
    map.set(key, { id, ref })
  }

  private dropFrameProxies(frame: PlayFrame): void {
    const map = this.proxies.get(frame)
    if (!map) return
    for (const slot of map.values()) this.dropProxySlot(slot)
    this.proxies.delete(frame)
  }

  private dropProxySlot(slot: ProxySlot): void {
    this.unref(slot.ref)
    this.objects.delete(slot.id)
  }

  private takeSceneProxies(frame: PlayFrame, sceneId: string): Map<string, ProxySlot> {
    const taken = new Map<string, ProxySlot>()
    const map = this.proxies.get(frame)
    if (!map) return taken
    for (const [key, slot] of map) {
      if (!sceneOwnsProxy(sceneId, key)) continue
      taken.set(key, slot)
      map.delete(key)
    }
    return taken
  }

  private adoptProxies(frame: PlayFrame, proxies: Map<string, ProxySlot>): void {
    if (proxies.size === 0) return
    let map = this.proxies.get(frame)
    if (!map) {
      map = new Map()
      this.proxies.set(frame, map)
    }
    for (const [key, slot] of proxies) {
      const object = this.objects.get(slot.id)
      if (object) object.frame = frame
      map.set(key, slot)
    }
    proxies.clear()
  }

  private pushPin(L: unknown, key: string): boolean {
    const ref = this.pins.get(key)
    if (ref === undefined) return false
    lua.lua_rawgeti(L, lua.LUA_REGISTRYINDEX, ref)
    return true
  }

  private pinTop(L: unknown, key: string): void {
    lua.lua_pushvalue(L, -1)
    this.pins.set(key, lauxlib.luaL_ref(L, lua.LUA_REGISTRYINDEX))
  }

  private dropPin(key: string): void {
    const ref = this.pins.get(key)
    if (ref === undefined) return
    this.pins.delete(key)
    this.unref(ref)
  }

  private dropStaleEntries(collectionId: number): void {
    const working = this.collections.get(collectionId)
    const live = new Set(working?.entries.map((entry) => entry.uid) ?? [])
    const prefix = `entry\0${collectionId}\0`
    for (const key of [...this.pins.keys()]) {
      if (!key.startsWith(prefix)) continue
      const uid = Number(key.slice(prefix.length))
      if (!live.has(uid)) this.dropPin(key)
    }
  }

  private indexProxy(L: unknown): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (!object || typeof key !== 'string') {
      lua.lua_pushnil(L)
      return 1
    }
    if (object.kind === 'menu') {
      if (key === 'new') return this.pushConstructors(L)
      const component = this.componentByHandle(object.frame, key)
      if (component) {
        this.pushPiece(object.frame, component.id, component)
        return 1
      }
      if (key === 'collisionAt') return this.pushBound(L, (state) => this.collisionAt(state))
      if (key === 'getMousePosition') return this.pushBound(L, (state) => this.canvasMouse(state))
      const menuAsset = this.menu(object.frame.menuId)
      if (menuAsset && (key === 'type' || key === 'name' || key === 'width' || key === 'height')) {
        const value = key === 'type' ? 'menu' : key === 'name' ? menuAsset.name : key === 'width' ? menuAsset.width : menuAsset.height
        this.pushValue(L, value)
        return 1
      }
      const menuEnv = this.compiled.get(object.frame)?.menuRef
      if (menuEnv !== undefined && this.pushRawField(menuEnv, key)) return 1
      lua.lua_pushnil(L)
      return 1
    }
    if (object.kind === 'composite') {
      if (key === 'new') return this.pushConstructors(L)
      const asset = this.compositeAsset(object.frame, object.instanceId)
      const child = key && asset ? findByHandle(canvasList(asset.components, this.added.get(object.frame), object.instanceId, true), key) : undefined
      if (child) {
        this.pushPiece(object.frame, `${object.instanceId}/${child.id}`, child)
        return 1
      }
      const menu = this.menu(object.frame.menuId)
      const piece = menu ? resolvePiece(menu, this.hooks.assets(), object.instanceId, this.added.get(object.frame)) : null
      if (!piece) {
        lua.lua_pushnil(L)
        return 1
      }
      if (key === 'collisionAt') return this.pushBound(L, (state) => this.collisionAt(state))
      if (key === 'getMousePosition') return this.pushBound(L, (state) => this.canvasMouse(state))
      if (key === 'remove') return this.pushBound(L, (state) => this.removePiece(state))
      if (componentSharedKeys.has(key)) {
        this.pushProperty(L, key, readComponentProperty(piece.component, object.frame.overrides[object.instanceId], this.hooks.assets(), key))
        return 1
      }
      const env = this.compiled.get(object.frame)?.composites.get(object.instanceId)
      if (env !== undefined && this.pushRawField(env, key)) return 1
      lua.lua_pushnil(L)
      return 1
    }
    if (object.kind === 'scene') {
      if (key === 'new') return this.pushConstructors(L)
      const scene = sceneById(this.hooks.assets(), object.sceneId)
      const child = key && scene ? findByHandle(canvasList(scene.components, this.added.get(object.frame), `scene:${object.sceneId}`, true), key) : undefined
      if (child && scene) {
        this.pushPiece(object.frame, sharedSceneId(scene.id, child.id), child)
        return 1
      }
      if (key === 'collisionAt') return this.pushBound(L, (state) => this.collisionAt(state))
      if (key === 'getMousePosition') return this.pushBound(L, (state) => this.canvasMouse(state))
      if (scene && (key === 'type' || key === 'name' || key === 'width' || key === 'height')) {
        const value = key === 'type' ? 'scene' : key === 'name' ? scene.name : key === 'width' ? scene.width : scene.height
        this.pushValue(L, value)
        return 1
      }
      const env = this.compiled.get(object.frame)?.scenes.get(object.sceneId)?.envRef
      if (env !== undefined && this.pushRawField(env, key)) return 1
      lua.lua_pushnil(L)
      return 1
    }
    if (object.kind === 'frame') {
      if (key === 'new') return this.pushConstructors(L)
      const piece = this.framePiece(object.frame, object.instanceId)
      const child = key && piece && isFrame(piece.component) ? findByHandle(canvasList(piece.component.children, this.added.get(object.frame), object.instanceId, true), key) : undefined
      if (child) {
        this.pushPiece(object.frame, `${object.instanceId}/${child.id}`, child)
        return 1
      }
      if (!piece) {
        lua.lua_pushnil(L)
        return 1
      }
      if (key === 'remove') return this.pushBound(L, (state) => this.removePiece(state))
      if (key === 'setPosition') return this.pushBound(L, (state) => this.placeInGrid(state))
      if ((key === 'x' || key === 'y' || key === 'width' || key === 'height') && this.pushLaidOut(L, object.frame, object.instanceId, key)) return 1
      if (componentSharedKeys.has(key) || componentProperty(piece.component.type, key)) {
        this.pushProperty(L, key, readComponentProperty(piece.component, object.frame.overrides[object.instanceId], this.hooks.assets(), key))
        return 1
      }
      const env = this.compiled.get(object.frame)?.components.get(object.instanceId)
      if (env !== undefined && this.pushRawField(env, key)) return 1
      lua.lua_pushnil(L)
      return 1
    }
    if (key === 'remove') return this.pushBound(L, (state) => this.removePiece(state))
    if (key === 'click') {
      const clicked = this.component(object)
      if (clicked?.type !== 'button' && clicked?.type !== 'image' && clicked?.type !== 'sprite') {
        lua.lua_pushnil(L)
        return 1
      }
      lua.lua_pushinteger(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      lua.lua_pushcclosure(L, (state: unknown) => this.clickProxy(state), 1)
      return 1
    }
    const component = this.component(object)
    if (!component) {
      lua.lua_pushnil(L)
      return 1
    }
    if (key === 'setPosition') return this.pushBound(L, (state) => this.placeInGrid(state))
    if ((key === 'x' || key === 'y' || key === 'width' || key === 'height') && this.pushLaidOut(L, object.frame, object.componentId, key)) return 1
    if (component.type === 'zField' && key === 'new') return this.pushConstructors(L)
    if (component.type === 'sceneViewer') {
      if (key === 'new') return this.pushConstructors(L)
      const scene = viewerScene(component, object.frame.overrides[object.componentId], this.hooks.assets())
      const child = key && scene ? findByHandle(canvasList(scene.components, this.added.get(object.frame), `scene:${scene.id}`, true), key) : undefined
      if (child && scene) {
        this.pushPiece(object.frame, sharedSceneId(scene.id, child.id), child)
        return 1
      }
    }
    if (component.type === 'sprite' && (key === 'start' || key === 'stop' || key === 'resume')) {
      lua.lua_pushinteger(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      lua.lua_pushcclosure(L, (state: unknown) => this.spriteCommand(state, key), 1)
      return 1
    }
    if (component.type === 'collider' && key === 'collisionWith') return this.pushBound(L, (state) => this.collisionWith(state))
    if (component.type === 'tile' && key === 'setTile') {
      lua.lua_pushinteger(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      lua.lua_pushcclosure(L, (state: unknown) => this.tileSet(state), 1)
      return 1
    }
    if (component.type === 'tilemap' && (key === 'getTile' || key === 'setTile')) {
      const method = key === 'getTile' ? this.tilemapGet : this.tilemapSet
      lua.lua_pushinteger(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      lua.lua_pushcclosure(L, (state: unknown) => method.call(this, state), 1)
      return 1
    }
    if (component.type === 'pageViewer' && key === 'finished') {
      lua.lua_pushboolean(L, this.viewerFinished(object.frame, object.componentId))
      return 1
    }
    if (component.type === 'pageViewer' && (key === 'load' || key === 'get' || key === 'getInput' || key === 'start' || key === 'stop' || key === 'resume' || key === 'finish')) {
      const method =
        key === 'load'
          ? this.viewerLoad
          : key === 'get'
            ? this.viewerGet
            : key === 'getInput'
              ? this.viewerGetInput
              : key === 'start'
                ? this.viewerStart
                : key === 'stop'
                  ? this.viewerStop
                  : key === 'resume'
                    ? this.viewerResume
                    : this.viewerFinish
      lua.lua_pushinteger(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      lua.lua_pushcclosure(L, (state: unknown) => method.call(this, state), 1)
      return 1
    }
    if (component.type === 'pageViewer' && !pageViewerOwn.has(key) && this.pushViewerFunction(L, object.frame, object.componentId, key)) return 1
    if (component.type === 'pageViewer' && key === 'book') {
      const bookId = object.frame.overrides[object.componentId]?.pageBook
      if (bookId !== undefined) {
        this.pushValue(L, this.books.get(bookId)?.location ?? null)
        return 1
      }
    }
    if (!componentProperty(component.type, key)) {
      const env = this.compiled.get(object.frame)?.components.get(object.componentId)
      if (env !== undefined && this.pushRawField(env, key)) return 1
    }
    this.pushProperty(L, key, readComponentProperty(component, object.frame.overrides[object.componentId], this.hooks.assets(), key, this.displayScale))
    return 1
  }

  private newIndexProxy(L: unknown): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    const key = lua.lua_type(L, 2) === lua.LUA_TSTRING ? lua.lua_tojsstring(L, 2) : ''
    if (!object || typeof key !== 'string') return this.fail(L, 'That value cannot be changed from a script.')
    if (object.kind === 'composite') {
      if (key === 'new') return this.fail(L, 'new cannot be changed.')
      if (key === 'self' || key === 'parent') return this.fail(L, `${key} cannot be changed.`)
      const asset = this.compositeAsset(object.frame, object.instanceId)
      if (key && asset && handleTaken(canvasList(asset.components, this.added.get(object.frame), object.instanceId, true), key, '')) return this.fail(L, 'That value cannot be changed from a script.')
      if (componentSharedKeys.has(key)) {
        try {
          const menu = this.menu(object.frame.menuId)
          if (!menu) throw new Error('That menu is no longer open.')
          writeComponentProperty(menu, object.instanceId, object.frame.overrides, key, this.readValue(L, 3), this.hooks.assets(), this.added.get(object.frame))
          this.hooks.changed()
        } catch (error) {
          return this.fail(L, error instanceof Error ? error.message : 'Could not update that value.')
        }
        return 0
      }
      const env = this.compiled.get(object.frame)?.composites.get(object.instanceId)
      if (env === undefined) return this.fail(L, 'That value cannot be changed from a script.')
      this.pushRef(env)
      lua.lua_pushvalue(this.state, 3)
      lua.lua_setfield(this.state, -2, S(key))
      lua.lua_pop(this.state, 1)
      return 0
    }
    if (object.kind === 'menu') {
      if (key === 'new') return this.fail(L, 'new cannot be changed.')
      if (key === 'self' || key === 'parent' || key === 'type' || key === 'name' || key === 'width' || key === 'height' || key === 'collisionAt' || key === 'getMousePosition') {
        return this.fail(L, `${key} cannot be changed.`)
      }
      const menuAsset = this.menu(object.frame.menuId)
      if (key && menuAsset && handleTaken(canvasList(menuAsset.components, this.added.get(object.frame), '', true), key, '')) {
        return this.fail(L, 'That value cannot be changed from a script.')
      }
      const env = this.compiled.get(object.frame)?.menuRef
      if (env === undefined) return this.fail(L, 'That value cannot be changed from a script.')
      this.writeEnvField(env, key)
      return 0
    }
    if (object.kind === 'scene') {
      if (key === 'new') return this.fail(L, 'new cannot be changed.')
      if (key === 'self' || key === 'parent') return this.fail(L, `${key} cannot be changed.`)
      const scene = sceneById(this.hooks.assets(), object.sceneId)
      if (key === 'type' || key === 'name' || key === 'width' || key === 'height' || key === 'collisionAt') {
        return this.fail(L, `${key} cannot be changed.`)
      }
      if (key && scene && handleTaken(canvasList(scene.components, this.added.get(object.frame), `scene:${object.sceneId}`, true), key, '')) {
        return this.fail(L, 'That value cannot be changed from a script.')
      }
      const env = this.compiled.get(object.frame)?.scenes.get(object.sceneId)?.envRef
      if (env === undefined) return this.fail(L, 'That value cannot be changed from a script.')
      this.pushRef(env)
      lua.lua_pushvalue(this.state, 3)
      lua.lua_setfield(this.state, -2, S(key))
      lua.lua_pop(this.state, 1)
      return 0
    }
    if (object.kind === 'frame') {
      if (key === 'new') return this.fail(L, 'new cannot be changed.')
      if (key === 'self' || key === 'parent') return this.fail(L, `${key} cannot be changed.`)
      const piece = this.framePiece(object.frame, object.instanceId)
      if (key && piece && isFrame(piece.component) && handleTaken(canvasList(piece.component.children, this.added.get(object.frame), object.instanceId, true), key, '')) {
        return this.fail(L, 'That value cannot be changed from a script.')
      }
      const known = piece ? componentSharedKeys.has(key) || componentProperty(piece.component.type, key) : false
      if (known) {
        try {
          const menu = this.menu(object.frame.menuId)
          if (!menu) throw new Error('That menu is no longer open.')
          writeComponentProperty(menu, object.instanceId, object.frame.overrides, key, this.readValue(L, 3), this.hooks.assets(), this.added.get(object.frame))
          this.hooks.changed()
        } catch (error) {
          return this.fail(L, error instanceof Error ? error.message : 'Could not update that value.')
        }
        return 0
      }
      const env = this.compiled.get(object.frame)?.components.get(object.instanceId)
      if (env === undefined) return this.fail(L, 'That value cannot be changed from a script.')
      this.pushRef(env)
      lua.lua_pushvalue(this.state, 3)
      lua.lua_setfield(this.state, -2, S(key))
      lua.lua_pop(this.state, 1)
      return 0
    }
    if (object.kind !== 'component') return this.fail(L, 'That value cannot be changed from a script.')
    const component = this.component(object)
    if (component?.type === 'pageViewer' && key === 'finished') return this.fail(L, 'finished cannot be changed.')
    if (component?.type === 'pageViewer' && lua.lua_isfunction(L, 3) && !pageViewerOwn.has(key)) {
      this.storeViewerFunction(object.frame, object.componentId, key)
      return 0
    }
    if (key === 'self' || key === 'parent' || key === 'new') return this.fail(L, `${key} cannot be changed.`)
    if (component && componentCall(component.type, key)) return this.fail(L, `${key} cannot be changed.`)
    try {
      const menu = this.menu(object.frame.menuId)
      if (!menu) throw new Error('That menu is no longer open.')
      if (component?.type === 'sceneViewer' && key) {
        const viewed = viewerScene(component, object.frame.overrides[object.componentId], this.hooks.assets())
        if (viewed && handleTaken(canvasList(viewed.components, this.added.get(object.frame), `scene:${viewed.id}`, true), key, '')) {
          return this.fail(L, 'That value cannot be changed from a script.')
        }
      }
      if (component && !componentProperty(component.type, key)) {
        const env = this.compiled.get(object.frame)?.components.get(object.componentId)
        if (env === undefined) return this.fail(L, 'That value cannot be changed from a script.')
        this.writeEnvField(env, key)
        return 0
      }
      writeComponentProperty(menu, object.componentId, object.frame.overrides, key, this.readValue(L, 3), this.hooks.assets(), this.added.get(object.frame))
      if (component?.type === 'pageViewer' && key === 'progressive') this.syncProgressive(object.frame, object.componentId)
      this.hooks.changed()
      if (component?.type === 'pageViewer' && (key === 'book' || key === 'page')) this.runPageLoad(object.frame, object.componentId)
      if (component?.type === 'sceneViewer' && key === 'scene') {
        const scene = viewerScene(component, object.frame.overrides[object.componentId], this.hooks.assets())
        if (scene && this.ensureScene(object.frame, scene)) this.loadScene(object.frame, scene)
      }
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not update that value.')
    }
    return 0
  }

  private gameMouse(L: unknown): number {
    const frame = this.modalFrame ?? this.menuFrame
    return frame ? this.pushPoint(L, this.pointerIn(frame)) : this.pushPoint(L, null)
  }

  private canvasMouse(L: unknown): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    if (!object || object.kind === 'component') return this.pushPoint(L, null)
    const here = this.pointerIn(object.frame)
    if (!here) return this.pushPoint(L, null)
    if (object.kind === 'menu') return this.pushPoint(L, here)
    const menu = this.menu(object.frame.menuId)
    if (!menu) return this.pushPoint(L, null)
    const survey = surveyPointer(menu, this.hooks.assets(), object.frame.overrides, here, this.displayScale, this.added.get(object.frame))
    if (object.kind === 'composite') return this.pushPoint(L, survey.compositePoint.get(object.instanceId) ?? null)
    if (object.kind === 'frame') return this.pushPoint(L, survey.framePoint.get(object.instanceId) ?? null)
    return this.pushPoint(L, survey.scenePoint.get(object.sceneId) ?? null)
  }

  private pointerIn(frame: PlayFrame): Point | null {
    if (!this.pointer) return null
    const menu = this.menu(frame.menuId)
    if (!menu) return null
    return menuPoint(this.pointer, this.viewport, menu.width, menu.height)
  }

  private pushPoint(L: unknown, point: Point | null): number {
    if (!point) {
      lua.lua_pushnil(L)
      return 1
    }
    lua.lua_createtable(L, 0, 2)
    lua.lua_pushnumber(L, point.x)
    lua.lua_setfield(L, -2, S('x'))
    lua.lua_pushnumber(L, point.y)
    lua.lua_setfield(L, -2, S('y'))
    return 1
  }

  private mouseEnv(compiled: CompiledMenu, target: MouseTarget): number | undefined {
    if (target.kind === 'menu') return compiled.menuRef
    if (target.kind === 'scene') return compiled.scenes.get(target.id)?.envRef
    if (target.kind === 'composite') return compiled.composites.get(target.id)
    return compiled.components.get(target.id)
  }

  private mouseObject(frame: PlayFrame, target: MouseTarget): RuntimeObject {
    if (target.kind === 'menu') return { kind: 'menu', frame }
    if (target.kind === 'scene') return { kind: 'scene', frame, sceneId: target.id }
    if (target.kind === 'composite') return { kind: 'composite', frame, instanceId: target.id }
    return { kind: 'component', frame, componentId: target.id }
  }

  private spriteCommand(L: unknown, action: 'start' | 'stop' | 'resume'): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    if (!object || object.kind !== 'component' || this.component(object)?.type !== 'sprite') return this.fail(L, 'That sprite is no longer here.')
    const current = { ...(object.frame.overrides[object.componentId] ?? {}) }
    if (action === 'start') restartSprite(current)
    else if (action === 'stop') current.playing = false
    else if (!current.finished) current.playing = true
    object.frame.overrides[object.componentId] = current
    this.hooks.changed()
    return 0
  }

  private clickProxy(L: unknown): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    if (object?.kind === 'component') this.activate(object.frame, object.componentId)
    return 0
  }

  /** A sprite frame number is a whole number in Lua, so it prints as 1. */
  private pushProperty(L: unknown, key: string, value: ScriptValue): void {
    if (key === 'frame' && typeof value === 'number') lua.lua_pushinteger(L, value)
    else this.pushValue(L, value)
  }

  private pushValue(L: unknown, value: ScriptValue): void {
    if (typeof value === 'string') lua.lua_pushstring(L, S(value))
    else if (typeof value === 'boolean') lua.lua_pushboolean(L, value)
    else if (typeof value === 'number') lua.lua_pushnumber(L, value)
    else if (Array.isArray(value)) {
      lua.lua_createtable(L, value.length, 0)
      value.forEach((item, index) => {
        lua.lua_pushstring(L, S(item))
        lua.lua_rawseti(L, -2, index + 1)
      })
    } else lua.lua_pushnil(L)
  }

  private readValue(L: unknown, index: number): ScriptValue {
    const type = lua.lua_type(L, index)
    if (type === lua.LUA_TNIL || type === lua.LUA_TNONE) return null
    if (type === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, index) === true
    if (type === lua.LUA_TNUMBER) return lua.lua_tonumber(L, index)
    if (type === lua.LUA_TSTRING) return lua.lua_tojsstring(L, index)
    if (type === lua.LUA_TTABLE) return this.readStringList(L, index)
    throw new Error('Scripts can set text, numbers, lists of text, paths, and true or false.')
  }

  private readStringList(L: unknown, index: number): string[] {
    const abs = lua.lua_absindex(L, index)
    const list: string[] = []
    for (let item = 1; ; item += 1) {
      lua.lua_rawgeti(L, abs, item)
      if (lua.lua_type(L, -1) === lua.LUA_TNIL) {
        lua.lua_pop(L, 1)
        break
      }
      if (lua.lua_type(L, -1) !== lua.LUA_TSTRING) {
        lua.lua_pop(L, 1)
        throw new Error('A list of text is required.')
      }
      const text = lua.lua_tojsstring(L, -1)
      lua.lua_pop(L, 1)
      if (typeof text !== 'string') throw new Error('A list of text is required.')
      list.push(text)
    }
    return list
  }

  private fail(L: unknown, message: string): number {
    lauxlib.luaL_error(L, S(message.replace(/%/g, '%%')))
    return 0
  }

  private errorText(): string {
    const text = lua.lua_tojsstring(this.state, -1)
    return typeof text === 'string' ? text : 'Script error'
  }

  private menu(menuId: string): MenuAsset | null {
    const asset = this.hooks.assets().find((item) => item.id === menuId)
    return asset?.type === 'menu' ? asset : null
  }

  loadPages(frame: PlayFrame): void {
    const menu = this.menu(frame.menuId)
    if (!menu) return
    visitPieces(menu, this.hooks.assets(), ({ instanceId, component }) => {
      if (component.type === 'pageViewer') this.runPageLoad(frame, instanceId)
    }, this.added.get(frame))
  }

  private runPageLoad(frame: PlayFrame, componentId: string): void {
    const component = this.component({ frame, componentId })
    if (component?.type !== 'pageViewer') return
    const found = this.viewerContent(frame, componentId, component)
    this.dropMethods(frame, componentId)
    if (!found) {
      this.reveals.get(frame)?.delete(componentId)
      return
    }
    this.beginReveal(frame, componentId)
    const source = found.page.script ?? ''
    if (!source.trim()) return
    const label = `${found.page.name} onLoad`
    const top = lua.lua_gettop(this.state)
    const env = this.newEnv(null)
    const viewer: RuntimeObject = { kind: 'component', frame, componentId }
    try {
      this.setParent(env, viewer)
      this.runChunk(source, label, env)
      this.pushRef(env)
      lua.lua_pushstring(this.state, S('onLoad'))
      lua.lua_rawget(this.state, -2)
      if (!lua.lua_isfunction(this.state, -1)) {
        this.hooks.log('error', `${label}: onLoad() is missing.`)
        return
      }
      lua.lua_remove(this.state, -2)
      this.pushProxy({ kind: 'component', frame, componentId })
      if (lua.lua_pcall(this.state, 1, 0, 0) !== lua.LUA_OK) {
        this.hooks.log('error', `${label}: ${this.errorText()}`)
      }
    } catch (error) {
      this.hooks.log('error', `${label}: ${error instanceof Error ? error.message : 'Script error'}`)
    } finally {
      lua.lua_settop(this.state, top)
      this.unref(env)
    }
  }

  advanceText(frames: PlayFrame[], elapsedMs: number): boolean {
    const elapsed = Math.min(Math.max(elapsedMs, 0), 500)
    if (elapsed <= 0) return false
    let changed = false
    for (const frame of frames) {
      const viewers = this.reveals.get(frame)
      if (!viewers) continue
      for (const [componentId, reveal] of viewers) {
        if (!reveal.playing || !this.viewerProgressive(frame, componentId)) continue
        if (reveal.total < 0) this.measureReveal(frame, componentId)
        if (reveal.shown >= reveal.total) {
          reveal.playing = false
          reveal.carry = 0
          continue
        }
        reveal.carry += (elapsed / 1000) * this.viewerRate(frame, componentId)
        const steps = Math.floor(reveal.carry)
        if (steps <= 0) continue
        reveal.carry -= steps
        reveal.shown = Math.min(reveal.total, reveal.shown + steps)
        if (reveal.shown >= reveal.total) {
          reveal.playing = false
          reveal.carry = 0
        }
        changed = true
      }
    }
    return changed
  }

  private viewerStart(L: unknown): number {
    return this.viewerCommand(L, 'start')
  }

  private viewerStop(L: unknown): number {
    return this.viewerCommand(L, 'stop')
  }

  private viewerResume(L: unknown): number {
    return this.viewerCommand(L, 'resume')
  }

  private viewerFinish(L: unknown): number {
    return this.viewerCommand(L, 'finish')
  }

  private viewerCommand(L: unknown, action: 'start' | 'stop' | 'resume' | 'finish'): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    if (!object || object.kind !== 'component') return this.fail(L, 'No page is loaded.')
    const component = this.component(object)
    if (component?.type !== 'pageViewer') return this.fail(L, 'No page is loaded.')
    const reveal = this.ensureReveal(object.frame, object.componentId)
    if (action === 'start') {
      this.setProgressive(object.frame, object.componentId, true)
      reveal.shown = 0
      reveal.carry = 0
      reveal.playing = true
    } else if (action === 'stop') {
      reveal.playing = false
      reveal.carry = 0
    } else if (action === 'resume') {
      if (this.viewerProgressive(object.frame, object.componentId) && (reveal.total < 0 || reveal.shown < reveal.total)) reveal.playing = true
    } else {
      if (reveal.total < 0) this.measureReveal(object.frame, object.componentId)
      if (reveal.total >= 0) reveal.shown = reveal.total
      reveal.playing = false
      reveal.carry = 0
    }
    this.hooks.changed()
    return 0
  }

  private syncProgressive(frame: PlayFrame, componentId: string): void {
    const reveal = this.ensureReveal(frame, componentId)
    if (this.viewerProgressive(frame, componentId)) {
      reveal.shown = 0
      reveal.carry = 0
      reveal.total = -1
      reveal.playing = true
      return
    }
    reveal.playing = false
    reveal.carry = 0
    if (reveal.total >= 0) reveal.shown = reveal.total
  }

  private beginReveal(frame: PlayFrame, componentId: string): void {
    const reveal = this.ensureReveal(frame, componentId)
    reveal.shown = 0
    reveal.carry = 0
    reveal.total = -1
    reveal.playing = this.viewerProgressive(frame, componentId)
  }

  private noteReveal(frame: PlayFrame, componentId: string, total: number): TextReveal {
    const reveal = this.ensureReveal(frame, componentId)
    const wasComplete = reveal.total >= 0 && !reveal.playing && reveal.shown >= reveal.total
    reveal.total = total
    if (wasComplete || reveal.shown > total) reveal.shown = total
    if (reveal.shown >= total) {
      reveal.playing = false
      reveal.carry = 0
    }
    return reveal
  }

  private measureReveal(frame: PlayFrame, componentId: string): void {
    const component = this.component({ frame, componentId })
    if (component?.type !== 'pageViewer') return
    if (!this.viewerContent(frame, componentId, component)) {
      const reveal = this.ensureReveal(frame, componentId)
      reveal.total = 0
      reveal.shown = 0
      reveal.playing = false
      return
    }
    this.displayViewer(frame, componentId, component)
  }

  private viewerFinished(frame: PlayFrame, componentId: string): boolean {
    if (!this.viewerProgressive(frame, componentId)) return true
    const reveal = this.reveals.get(frame)?.get(componentId)
    if (!reveal) return true
    if (reveal.total < 0) return false
    return reveal.shown >= reveal.total
  }

  private viewerProgressive(frame: PlayFrame, componentId: string): boolean {
    const component = this.component({ frame, componentId })
    if (component?.type !== 'pageViewer') return false
    const override = frame.overrides[componentId]?.progressive
    return typeof override === 'boolean' ? override : component.progressive
  }

  private viewerRate(frame: PlayFrame, componentId: string): number {
    const component = this.component({ frame, componentId })
    if (component?.type !== 'pageViewer') return 1
    const override = frame.overrides[componentId]?.rate
    const rate = typeof override === 'number' ? override : component.rate
    return rate > 0 ? rate : 1
  }

  private setProgressive(frame: PlayFrame, componentId: string, value: boolean): void {
    const current = { ...(frame.overrides[componentId] ?? {}) }
    current.progressive = value
    frame.overrides[componentId] = current
  }

  private ensureReveal(frame: PlayFrame, componentId: string): TextReveal {
    let viewers = this.reveals.get(frame)
    if (!viewers) {
      viewers = new Map()
      this.reveals.set(frame, viewers)
    }
    const existing = viewers.get(componentId)
    if (existing) return existing
    const reveal: TextReveal = { shown: 0, total: -1, playing: false, carry: 0 }
    viewers.set(componentId, reveal)
    return reveal
  }

  private ensureMethods(frame: PlayFrame, componentId: string): number {
    let tables = this.pageMethods.get(frame)
    if (!tables) {
      tables = new Map()
      this.pageMethods.set(frame, tables)
    }
    const existing = tables.get(componentId)
    if (existing !== undefined) return existing
    lua.lua_newtable(this.state)
    const ref = lauxlib.luaL_ref(this.state, lua.LUA_REGISTRYINDEX)
    tables.set(componentId, ref)
    return ref
  }

  private dropMethods(frame: PlayFrame, componentId: string): void {
    const tables = this.pageMethods.get(frame)
    const ref = tables?.get(componentId)
    if (!tables || ref === undefined) return
    this.unref(ref)
    tables.delete(componentId)
  }

  private dropFrameMethods(frame: PlayFrame): void {
    const tables = this.pageMethods.get(frame)
    if (!tables) return
    for (const ref of tables.values()) this.unref(ref)
    this.pageMethods.delete(frame)
  }

  private storeViewerFunction(frame: PlayFrame, componentId: string, key: string): void {
    const ref = this.ensureMethods(frame, componentId)
    this.pushRef(ref)
    lua.lua_pushvalue(this.state, 3)
    lua.lua_setfield(this.state, -2, S(key))
    lua.lua_pop(this.state, 1)
  }

  private pushViewerFunction(L: unknown, frame: PlayFrame, componentId: string, key: string): boolean {
    const ref = this.pageMethods.get(frame)?.get(componentId)
    if (ref === undefined) return false
    this.pushRef(ref)
    lua.lua_getfield(L, -1, S(key))
    lua.lua_remove(L, -2)
    if (lua.lua_type(L, -1) === lua.LUA_TNIL) {
      lua.lua_pop(L, 1)
      return false
    }
    return true
  }

  private component(object: { frame: PlayFrame; componentId: string }): MenuComponent | null {
    const menu = this.menu(object.frame.menuId)
    if (!menu) return null
    return resolvePiece(menu, this.hooks.assets(), object.componentId, this.added.get(object.frame))?.component ?? null
  }

  private compositeAsset(frame: PlayFrame, id: string): CompositeAsset | null {
    const menu = this.menu(frame.menuId)
    const piece = menu ? resolvePiece(menu, this.hooks.assets(), id, this.added.get(frame)) : null
    if (piece?.component.type !== 'composite') return null
    return compositeById(this.hooks.assets(), piece.component.compositeId)
  }

  private pushBound(L: unknown, method: (state: unknown) => number): number {
    lua.lua_pushinteger(L, lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    lua.lua_pushcclosure(L, method, 1)
    return 1
  }

  private framePiece(frame: PlayFrame, id: string) {
    const menu = this.menu(frame.menuId)
    if (!menu) return null
    return resolvePiece(menu, this.hooks.assets(), id, this.added.get(frame))
  }

  private pushLaidOut(L: unknown, frame: PlayFrame, id: string, key: 'x' | 'y' | 'width' | 'height'): boolean {
    const slash = id.lastIndexOf('/')
    if (slash < 0) return false
    const parent = this.framePiece(frame, id.slice(0, slash))
    if (!parent || !isFrame(parent.component)) return false
    const added = this.added.get(frame)
    const kids = canvasList(parent.component.children, added, parent.instanceId, true)
    const placed = frame.overrides[parent.instanceId]
    const width = Math.max(1, Math.abs(typeof placed?.width === 'number' ? placed.width : parent.component.width))
    const height = Math.max(1, Math.abs(typeof placed?.height === 'number' ? placed.height : parent.component.height))
    const host = this.frameForLayout(parent.component, placed)
    const laid = layoutFrame(
      host,
      width,
      height,
      kids.map((child) => {
        const childId = instanceId(parent.instanceId, child.id)
        const span = componentSpan(child, frame.overrides[childId])
        const cell = childCell(child, frame.overrides[childId])
        return { id: child.id, width: Math.abs(span.width), height: Math.abs(span.height), row: cell.row, column: cell.column }
      })
    )
    const place = laid.places.find((item) => item.id === id.slice(slash + 1))
    if (!place) return false
    this.pushValue(L, place[key])
    return true
  }

  private frameForLayout(component: MenuComponent, placed: SceneOverrides[string] | undefined): MenuComponent & { type: 'verticalFrame' | 'horizontalFrame' | 'gridFrame' } {
    if (!isFrame(component)) return component as never
    const shared = {
      gap: typeof placed?.gap === 'number' ? placed.gap : component.gap,
      padding: typeof placed?.padding === 'number' ? placed.padding : component.padding,
      alignMain: placed?.alignMain ?? component.alignMain,
      alignCross: placed?.alignCross ?? component.alignCross
    }
    if (component.type === 'gridFrame') {
      return {
        ...component,
        ...shared,
        flow: placed?.flow ?? component.flow,
        sizing: placed?.sizing ?? component.sizing,
        cellWidth: typeof placed?.cellWidth === 'number' ? placed.cellWidth : component.cellWidth,
        cellHeight: typeof placed?.cellHeight === 'number' ? placed.cellHeight : component.cellHeight
      }
    }
    return { ...component, ...shared, count: typeof placed?.count === 'number' ? placed.count : component.count }
  }

  private placeNewCell(target: SpawnTarget, component: MenuComponent): void {
    if (!target.parent) return
    const parent = this.framePiece(target.frame, target.parent)
    if (!parent || !isGrid(parent.component)) return
    const kids = canvasList(parent.component.children, this.added.get(target.frame), parent.instanceId, true)
    const flow = target.frame.overrides[parent.instanceId]?.flow ?? parent.component.flow
    const cell = nextCell(
      kids.map((child) => ({ id: child.id, ...childCell(child, target.frame.overrides[instanceId(parent.instanceId, child.id)]) })),
      flow
    )
    component.row = cell.row
    component.column = cell.column
  }

  private placeInGrid(L: unknown): number {
    try {
      const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
      if (!object || (object.kind !== 'component' && object.kind !== 'frame')) throw new Error('setPosition works on a component inside a grid.')
      const row = this.wholeArg(L, 2, 'setPosition')
      const column = this.wholeArg(L, 3, 'setPosition')
      if (row < 1 || column < 1) throw new Error('setPosition expects a row and column of 1 or more.')
      const componentId = object.kind === 'component' ? object.componentId : object.instanceId
      const slash = componentId.lastIndexOf('/')
      if (slash < 0) throw new Error('setPosition works on a component inside a grid.')
      const parentId = componentId.slice(0, slash)
      const parent = this.framePiece(object.frame, parentId)
      if (!parent || !isGrid(parent.component)) throw new Error('setPosition works on a component inside a grid.')
      const kids = canvasList(parent.component.children, this.added.get(object.frame), parentId, true)
      const cells = kids.map((child) => ({ id: child.id, ...childCell(child, object.frame.overrides[instanceId(parentId, child.id)]) }))
      const childId = componentId.slice(slash + 1)
      if (!cells.some((cell) => cell.id === childId)) throw new Error('setPosition works on a component inside a grid.')
      const flow = object.frame.overrides[parentId]?.flow ?? parent.component.flow
      const moved = moveCell(cells, childId, row, column, flow)
      moved.forEach((cell) => {
        const before = cells.find((item) => item.id === cell.id)
        if (before && before.row === cell.row && before.column === cell.column) return
        const id = instanceId(parentId, cell.id)
        const current = { ...(object.frame.overrides[id] ?? {}) }
        current.row = cell.row
        current.column = cell.column
        object.frame.overrides[id] = current
      })
      this.hooks.changed()
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not move that component.')
    }
  }

  private pushPiece(frame: PlayFrame, id: string, component: MenuComponent): void {
    if (component.type === 'composite') this.pushProxy({ kind: 'composite', frame, instanceId: id })
    else if (isFrame(component)) this.pushProxy({ kind: 'frame', frame, instanceId: id })
    else this.pushProxy({ kind: 'component', frame, componentId: id })
  }

  addedFor(frame: PlayFrame): AddedMap {
    const live = this.added.get(frame)
    if (!live) return {}
    const copy: AddedMap = {}
    for (const [key, list] of Object.entries(live)) copy[key] = list.slice()
    return copy
  }

  private addedOf(frame: PlayFrame): AddedMap {
    let map = this.added.get(frame)
    if (!map) {
      map = {}
      this.added.set(frame, map)
    }
    return map
  }

  private takeSceneAdded(frame: PlayFrame, sceneId: string): AddedMap {
    const map = this.added.get(frame)
    if (!map) return {}
    const prefix = `scene:${sceneId}`
    const moved: AddedMap = {}
    for (const key of Object.keys(map)) {
      if (key !== prefix && !key.startsWith(`${prefix}/`)) continue
      const list = map[key]
      if (!list) continue
      moved[key] = list
      delete map[key]
    }
    return moved
  }

  private pushConstructors(L: unknown): number {
    const id = lua.lua_tointeger(L, lua.lua_upvalueindex(1))
    lua.lua_newtable(L)
    for (const kind of spawnKinds) {
      lua.lua_pushinteger(L, id)
      lua.lua_pushstring(L, S(kind))
      lua.lua_pushcclosure(L, (state: unknown) => this.spawnCall(state), 2)
      lua.lua_setfield(L, -2, S(kind))
    }
    return 1
  }

  private spawnCall(L: unknown): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    const kindName = lua.lua_tojsstring(L, lua.lua_upvalueindex(2))
    if (!object || typeof kindName !== 'string' || !isSpawnKind(kindName)) return this.fail(L, 'That component cannot be added.')
    try {
      const target = this.spawnTarget(object)
      const component = buildSpawned(kindName, this.spawnRequest(L, kindName), this.spawnSiblings(target), this.hooks.assets())
      if (component.type === 'composite' && component.compositeId && target.stack.includes(component.compositeId)) {
        throw new Error('That composite is already inside itself.')
      }
      if (target.field) component.z = 0
      this.placeNewCell(target, component)
      this.adopt(target.frame, this.storageKey(target), component)
      this.compileSpawned(target, component, true)
      this.hooks.changed()
      this.pushPiece(target.frame, instanceId(target.parent, component.id), component)
      return 1
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not add that component.')
    }
  }

  private spawnRequest(L: unknown, kind: SpawnKind): SpawnRequest {
    const first = this.optionalText(L, 1)
    const second = this.optionalText(L, 2)
    if (kind === 'label' || kind === 'text') return { text: first, handle: second }
    if (kind === 'collider') return { shape: first, handle: second }
    return { path: first, handle: second }
  }

  private optionalText(L: unknown, index: number): string | null {
    const type = lua.lua_type(L, index)
    if (type === lua.LUA_TNONE || type === lua.LUA_TNIL) return null
    if (type !== lua.LUA_TSTRING) throw new Error('That argument expects text.')
    const text = lua.lua_tojsstring(L, index)
    return typeof text === 'string' ? text : null
  }

  private spawnTarget(object: RuntimeObject): SpawnTarget {
    if (object.kind === 'menu') {
      const compiled = this.compiled.get(object.frame)
      if (!compiled) throw new Error('That menu is no longer open.')
      return { frame: object.frame, parent: '', parentRef: compiled.menuRef, stack: [] }
    }
    if (object.kind === 'scene') {
      const env = this.compiled.get(object.frame)?.scenes.get(object.sceneId)?.envRef
      if (env === undefined) throw new Error('That scene is no longer open.')
      const parent = `scene:${object.sceneId}`
      return { frame: object.frame, parent, parentRef: env, stack: this.assetStack(object.frame, parent) }
    }
    if (object.kind === 'frame') {
      const env = this.compiled.get(object.frame)?.components.get(object.instanceId)
      if (env === undefined) throw new Error('That frame is no longer open.')
      return { frame: object.frame, parent: object.instanceId, parentRef: env, stack: this.assetStack(object.frame, object.instanceId) }
    }
    if (object.kind === 'composite') {
      const env = this.compiled.get(object.frame)?.composites.get(object.instanceId)
      if (env === undefined) throw new Error('That composite is no longer open.')
      return { frame: object.frame, parent: object.instanceId, parentRef: env, stack: this.assetStack(object.frame, object.instanceId) }
    }
    if (object.kind === 'component') {
      const component = this.component(object)
      if (component?.type === 'zField') {
        const slash = object.componentId.lastIndexOf('/')
        const parent = slash >= 0 ? object.componentId.slice(0, slash) : ''
        const field = slash >= 0 ? object.componentId.slice(slash + 1) : object.componentId
        const env = this.envForParent(object.frame, parent)
        if (env === undefined) throw new Error('That canvas is no longer open.')
        return { frame: object.frame, parent, field, parentRef: env, stack: this.assetStack(object.frame, parent) }
      }
      if (component?.type !== 'sceneViewer') throw new Error('Add a component to a menu, a scene, a composite, or a Z field.')
      const scene = viewerScene(component, object.frame.overrides[object.componentId], this.hooks.assets())
      if (!scene) throw new Error('Choose a scene before adding to it.')
      if (this.ensureScene(object.frame, scene)) this.loadScene(object.frame, scene)
      const env = this.compiled.get(object.frame)?.scenes.get(scene.id)?.envRef
      if (env === undefined) throw new Error('That scene is no longer open.')
      const parent = `scene:${scene.id}`
      return { frame: object.frame, parent, parentRef: env, stack: this.assetStack(object.frame, parent) }
    }
    throw new Error('Add a component to a menu, a scene, a composite, or a Z field.')
  }

  private storageKey(target: SpawnTarget): string {
    return target.field ? fieldBin(target.parent, target.field) : target.parent
  }

  private spawnSiblings(target: SpawnTarget): MenuComponent[] {
    return canvasComponents(canvasList(this.authoredAt(target), this.added.get(target.frame), target.parent, true))
  }

  private authoredAt(target: SpawnTarget): readonly MenuComponent[] {
    const menu = this.menu(target.frame.menuId)
    if (menu && target.parent) {
      const piece = resolvePiece(menu, this.hooks.assets(), target.parent, this.added.get(target.frame))
      if (piece && isFrame(piece.component)) return piece.component.children
    }
    if (!target.parent) return menu?.components ?? []
    if (target.parent.startsWith('scene:') && !target.parent.slice('scene:'.length).includes('/')) {
      return sceneById(this.hooks.assets(), target.parent.slice('scene:'.length))?.components ?? []
    }
    return this.compositeAsset(target.frame, target.parent)?.components ?? []
  }

  private adopt(frame: PlayFrame, parent: string, component: MenuComponent): void {
    const map = this.addedOf(frame)
    const list = map[parent] ?? []
    list.push(component)
    map[parent] = list
  }

  private compileSpawned(target: SpawnTarget, component: MenuComponent, live: boolean): void {
    const compiled = this.compiled.get(target.frame)
    if (!compiled) throw new Error('That canvas is no longer open.')
    this.compilePieces(target.frame, [component], target.parentRef, target.parent, target.stack, compiled.components, compiled.composites)
    if (!live) return
    if (isFrame(component)) {
      this.runCompositeLoads(target.frame, [component], target.parent, target.stack, false)
      return
    }
    if (component.type === 'composite') {
      this.runCompositeLoads(target.frame, [component], target.parent, target.stack, false)
      const sceneId = target.parent.startsWith('scene:') ? target.parent.slice('scene:'.length).split('/')[0] ?? '' : ''
      if (!sceneId || this.sceneShown(target.frame, sceneId)) {
        this.runCompositeShows(target.frame, [component], target.parent, target.stack, false)
      }
      return
    }
    if (component.type === 'sceneViewer') {
      const scene = sceneById(this.hooks.assets(), component.sceneId)
      if (scene && this.ensureScene(target.frame, scene)) this.loadScene(target.frame, scene)
      this.runSceneShows(target.frame)
    }
    const id = instanceId(target.parent, component.id)
    const env = compiled.components.get(id)
    if (!env) return
    this.setSelf(env, { kind: 'component', frame: target.frame, componentId: id })
    this.callHook(env, 'onLoad', `${component.name} onLoad`)
  }

  private restoreAdded(frame: PlayFrame, pieces: SavedPiece[] | undefined): void {
    if (!pieces?.length) return
    const ordered = pieces.slice().sort((left, right) => left.parent.length - right.parent.length || left.parent.localeCompare(right.parent))
    for (const piece of ordered) {
      if (!piece || typeof piece.parent !== 'string' || !piece.component || typeof piece.component !== 'object') continue
      const component = JSON.parse(JSON.stringify(piece.component)) as MenuComponent
      if (!component.id || typeof component.type !== 'string') continue
      const field = typeof piece.field === 'string' ? piece.field : ''
      const parentRef = this.envForParent(frame, piece.parent)
      if (parentRef === undefined) continue
      this.adopt(frame, field ? fieldBin(piece.parent, field) : piece.parent, component)
      this.compileSpawned({ frame, parent: piece.parent, ...(field ? { field } : {}), parentRef, stack: this.assetStack(frame, piece.parent) }, component, false)
    }
  }

  private envForParent(frame: PlayFrame, parent: string): number | undefined {
    const compiled = this.compiled.get(frame)
    if (!compiled) return undefined
    if (!parent) return compiled.menuRef
    if (parent.startsWith('scene:') && !parent.slice('scene:'.length).includes('/')) {
      return compiled.scenes.get(parent.slice('scene:'.length))?.envRef
    }
    const menu = this.menu(frame.menuId)
    const piece = menu ? resolvePiece(menu, this.hooks.assets(), parent, this.added.get(frame)) : null
    if (piece && isFrame(piece.component)) return compiled.components.get(parent)
    return compiled.composites.get(parent)
  }

  private assetStack(frame: PlayFrame, parent: string): string[] {
    const stack: string[] = []
    const sceneRoot = parent.startsWith('scene:') ? parent.slice('scene:'.length).split('/')[0] ?? '' : ''
    if (sceneRoot) stack.push(sceneRoot)
    if (!parent || (sceneRoot && parent === `scene:${sceneRoot}`)) return stack
    const menu = this.menu(frame.menuId)
    if (!menu) return stack
    const local = sceneRoot ? parent.slice(parent.indexOf('/') + 1) : parent
    let components: readonly MenuComponent[] = sceneRoot
      ? (sceneById(this.hooks.assets(), sceneRoot)?.components ?? [])
      : menu.components
    let key = sceneRoot ? `scene:${sceneRoot}` : ''
    for (const part of local.split('/').filter(Boolean)) {
      const found = findInList(canvasList(components, this.added.get(frame), key, true), part)?.component
      if (found?.type !== 'composite' || !found.compositeId) break
      stack.push(found.compositeId)
      const asset = compositeById(this.hooks.assets(), found.compositeId)
      if (!asset) break
      key = instanceId(key, found.id)
      components = asset.components
    }
    return stack
  }

  private removePiece(L: unknown): number {
    const object = this.objects.get(lua.lua_tointeger(L, lua.lua_upvalueindex(1)))
    if (!object || (object.kind !== 'component' && object.kind !== 'composite' && object.kind !== 'frame')) {
      return this.fail(L, 'Only a component added from a script can be removed.')
    }
    const id = object.kind === 'component' ? object.componentId : object.instanceId
    try {
      this.removeAdded(object.frame, id)
      this.hooks.changed()
      return 0
    } catch (error) {
      return this.fail(L, error instanceof Error ? error.message : 'Could not remove that component.')
    }
  }

  private removeAdded(frame: PlayFrame, id: string): void {
    const map = this.added.get(frame)
    const located = map ? this.locateAdded(map, id) : null
    if (!map || !located) throw new Error('Only a component added from a script can be removed.')
    const list = map[located.key]
    list?.splice(located.index, 1)
    if (!list?.length) delete map[located.key]
    for (const key of Object.keys(map)) {
      if (key === id || key.startsWith(`${id}/`)) delete map[key]
    }
    const compiled = this.compiled.get(frame)
    const dropEnv = (envs: Map<string, number> | undefined): void => {
      if (!envs) return
      for (const [key, ref] of [...envs]) {
        if (key !== id && !key.startsWith(`${id}/`)) continue
        this.unref(ref)
        envs.delete(key)
      }
    }
    dropEnv(compiled?.components)
    dropEnv(compiled?.composites)
    for (const key of Object.keys(frame.overrides)) {
      if (key === id || key.startsWith(`${id}/`)) delete frame.overrides[key]
    }
    const presented = this.presented.get(frame)
    if (presented) {
      for (const key of [...presented]) {
        if (key === id || key.startsWith(`${id}/`)) presented.delete(key)
      }
    }
    const failed = this.compositeFailed.get(frame)
    if (failed) {
      for (const key of [...failed]) {
        if (key === id || key.startsWith(`${id}/`)) failed.delete(key)
      }
    }
  }

  private locateAdded(map: AddedMap, id: string): { key: string; index: number } | null {
    const slash = id.lastIndexOf('/')
    const parent = slash >= 0 ? id.slice(0, slash) : ''
    const localId = slash >= 0 ? id.slice(slash + 1) : id
    const direct = map[parent]
    const directAt = direct?.findIndex((item) => item.id === localId) ?? -1
    if (direct && directAt >= 0) return { key: parent, index: directAt }
    const prefix = parent ? `${parent}/~` : '~'
    for (const key of Object.keys(map)) {
      if (!key.startsWith(prefix) || key.slice(prefix.length).includes('/')) continue
      const list = map[key]
      const index = list?.findIndex((item) => item.id === localId) ?? -1
      if (list && index >= 0) return { key, index }
    }
    return null
  }

  private componentByHandle(frame: PlayFrame, handle: string): MenuComponent | null {
    if (!handle) return null
    const menu = this.menu(frame.menuId)
    return menu ? findByHandle(canvasList(menu.components, this.added.get(frame), '', true), handle) : null
  }
}

function savedPieces(sceneId: string, added: AddedMap): SavedPiece[] {
  const prefix = `scene:${sceneId}`
  const pieces: SavedPiece[] = []
  for (const [key, list] of Object.entries(added)) {
    const place = binPlace(key)
    if (place.parent !== prefix && !place.parent.startsWith(`${prefix}/`)) continue
    for (const component of list) {
      const saved: SavedPiece = { parent: place.parent, component: JSON.parse(JSON.stringify(component)) as MenuComponent }
      if (place.field) saved.field = place.field
      pieces.push(saved)
    }
  }
  return pieces
}

function sourceFor(assets: Asset[], scriptId: string | null): string {
  if (!scriptId) return ''
  const asset = assets.find((item) => item.id === scriptId)
  return asset?.type === 'script' ? asset.source : ''
}

function scriptStamp(menu: MenuAsset, assets: Asset[]): string {
  const canvas = (components: MenuComponent[], script: string, scriptId: string | null, stack: string[]): unknown => ({
    script,
    shared: sourceFor(assets, scriptId),
    components: directPieces(components).map((component) => {
      const nested = component.type === 'composite' ? compositeById(assets, component.compositeId) : null
      const viewed = component.type === 'sceneViewer' ? sceneById(assets, component.sceneId) : null
      const cycle = nested ? stack.includes(nested.id) : viewed ? stack.includes(viewed.id) : false
      return {
        id: component.id,
        handle: component.handle,
        script: component.type === 'composite' ? '' : component.script,
        shared: component.type === 'composite' ? '' : sourceFor(assets, component.scriptId),
        nested:
          nested && !cycle
            ? canvas(nested.components, nested.script, nested.scriptId, [...stack, nested.id])
            : viewed && !cycle
              ? canvas(viewed.components, viewed.script, viewed.scriptId, [...stack, viewed.id])
              : null
      }
    })
  })
  return JSON.stringify(canvas(menu.components, menu.script, menu.scriptId, [menu.id]))
}
