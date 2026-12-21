import { defineStore } from 'pinia'
import { PlaySession } from '@shared/playSession'
import { saveFileName, storageSavePort, type SaveKind, type SavePort } from '@shared/saves'
import type { PageDisplay } from '@shared/books'
import type { ComponentOverride, SceneOverrides, ScriptValue } from '@shared/overrides'
import type { AddedMap } from '@shared/spawned'
import type { Asset } from '@shared/types'

export type PlayStatus = 'stopped' | 'running' | 'paused'

let session: PlaySession | null = null
let publishing = false

export const usePlayStore = defineStore('play', {
  state: () => ({
    status: 'stopped' as PlayStatus,
    pausedByTab: false,
    history: [] as string[],
    index: 0,
    pressedId: null as string | null,
    logs: [] as { tone: 'message' | 'error'; text: string }[],
    overrides: {} as SceneOverrides,
    added: {} as AddedMap,
    pages: {} as Record<string, PageDisplay>,
    modals: [] as { menuId: string; overrides: SceneOverrides; added: AddedMap }[],
    assetsOf: (() => []) as () => Asset[],
    globalScriptIdsOf: (() => []) as () => string[],
    projectDir: null as string | null
  }),
  getters: {
    currentId(state): string | null {
      return state.history[state.index] ?? null
    },
    started(state): boolean {
      return state.status !== 'stopped'
    },
    running(state): boolean {
      return state.status === 'running'
    },
    paused(state): boolean {
      return state.status === 'paused'
    },
    canBack(state): boolean {
      return state.status === 'running' && state.index > 0
    },
    canForward(state): boolean {
      return state.status === 'running' && state.index < state.history.length - 1
    }
  },
  actions: {
    bindAssets(assetsOf: () => Asset[]) {
      this.assetsOf = assetsOf
      if (session) session.assetsOf = assetsOf
    },
    bindGlobalScripts(globalScriptIdsOf: () => string[]) {
      this.globalScriptIdsOf = globalScriptIdsOf
      if (session) session.globalScriptIdsOf = globalScriptIdsOf
    },
    bindProject(projectDir: string | null) {
      this.projectDir = projectDir
    },
    start(entryId: string | null) {
      this.reset(entryId)
    },
    reset(entryId: string | null) {
      session?.dispose()
      session = new PlaySession()
      session.attachSaves(this.projectDir ? editorSavePort(this.projectDir) : null)
      session.assetsOf = this.assetsOf
      session.globalScriptIdsOf = this.globalScriptIdsOf
      session.audioUrl = (file) => window.peach.assetUrl(file)
      session.onChange = () => this.publish()
      session.reset(entryId)
      this.status = 'running'
      this.pausedByTab = false
      this.pressedId = null
      this.publish()
    },
    stop() {
      session?.dispose()
      session = null
      this.status = 'stopped'
      this.pausedByTab = false
      this.pressedId = null
      this.history = []
      this.index = 0
      this.logs = []
      this.overrides = {}
      this.added = {}
      this.pages = {}
      this.modals = []
    },
    pause(byTab = false) {
      if (this.status !== 'running' || !session) return
      session.pausePlay()
      this.status = 'paused'
      this.pausedByTab = byTab
      this.pressedId = null
    },
    resume() {
      if (this.status !== 'paused' || !session) return
      session.resumePlay()
      this.status = 'running'
      this.pausedByTab = false
    },
    togglePause() {
      if (this.status === 'running') this.pause()
      else if (this.status === 'paused') this.resume()
    },
    syncFocus(gameFocused: boolean) {
      if (!gameFocused && this.status === 'running') this.pause(true)
      else if (gameFocused && this.status === 'paused' && this.pausedByTab) this.resume()
    },
    open(menuId: string) {
      if (!menuId || this.status !== 'running') return
      session?.navigate(menuId)
      this.publish()
    },
    back() {
      if (this.status !== 'running') return
      session?.back()
      this.publish()
    },
    forward() {
      if (this.status !== 'running') return
      session?.forward()
      this.publish()
    },
    jump(index: number) {
      if (this.status !== 'running') return
      session?.jump(index)
      this.publish()
    },
    activate(componentId: string) {
      if (this.status !== 'running') return
      session?.activate(componentId)
      this.publish()
    },
    pressKey(code: string, edge: 'down' | 'up', fire = true): boolean {
      if (this.status !== 'running') return false
      const handled = session?.pressKey(code, edge, fire) ?? false
      if (handled && fire) this.publish()
      return handled
    },
    setTyping(typing: boolean) {
      session?.setTyping(typing)
    },
    setDisplayScale(scale: number) {
      session?.setDisplayScale(scale)
    },
    setPointer(point: { x: number; y: number } | null, viewport: { width: number; height: number }) {
      session?.setPointer(point, viewport)
    },
    pointerDown() {
      if (this.status !== 'running') return
      session?.pointerDown()
    },
    pointerUp() {
      if (this.status !== 'running') return
      session?.pointerUp()
    },
    tick(elapsedMs: number) {
      if (this.status !== 'running') return
      session?.tick(elapsedMs)
    },
    tickAudio(elapsedMs: number) {
      if (this.status !== 'running') return
      session?.tickAudio(elapsedMs)
    },
    unlockAudio() {
      if (this.status !== 'running') return
      session?.unlockAudio()
    },
    advanceText(elapsedMs: number) {
      if (this.status !== 'running') return
      session?.advanceText(elapsedMs)
    },
    setControl(componentId: string, value: ScriptValue) {
      if (this.status !== 'running') return
      session?.setControl(componentId, value)
      this.publish()
    },
    clearOverride(menuId: string, componentId: string, key: keyof ComponentOverride) {
      session?.clearOverride(menuId, componentId, key)
      this.publish()
    },
    prune(menuIds: Set<string>) {
      if (!session) return
      session.prune(menuIds)
      this.publish()
    },
    setPageInput(componentId: string, key: string, value: string) {
      if (this.status !== 'running') return
      session?.setPageInput(componentId, key, value)
      this.publish()
    },
    publish() {
      if (!session || publishing) return
      publishing = true
      try {
        session.refreshPages()
        this.history = session.frames.map((frame) => frame.menuId)
        this.index = session.index
        this.logs = [...session.logs]
        const live = session
        this.overrides = live.currentOverrides()
        this.added = live.addedPieces()
        this.modals = live.modals.map((frame) => ({ menuId: frame.menuId, overrides: { ...frame.overrides }, added: live.addedPieces(frame) }))
        this.pages = session.pages
      } finally {
        publishing = false
      }
    }
  }
})

function editorSavePort(projectDir: string): SavePort {
  const stored = storageSavePort(`peach-saves:${projectDir}`)
  return {
    read: stored.read,
    write: stored.write,
    pickImport: (_kind: SaveKind, accept) => {
      void window.peach.readTextFile().then((text) => {
        if (text != null) accept(text)
      })
    },
    pickExport: (kind, text) => {
      void window.peach.writeTextFile(saveFileName(kind), text)
    }
  }
}
