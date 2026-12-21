import { findAssetByLocation } from './refs'
import type { Asset, AudioAsset } from './types'

export type SavedAudioPlayer = {
  name: string
  sound: string | null
  loop: boolean
  volume: number
  time: number
  playing: boolean
  paused: boolean
}

export type SavedAudio = {
  volume: number
  players: SavedAudioPlayer[]
}

export type AudioVoice = {
  pause: () => void
  resume: () => void
  stop: () => void
  setVolume: (volume: number) => void
  setLoop: (loop: boolean) => void
  seek: (time: number) => void
  time: () => number
  duration: () => number
  playing: () => boolean
  paused: () => boolean
  ended: () => boolean
}

export type AudioBackend = {
  unlock: () => void
  load: (url: string) => Promise<{ duration: number }>
  play: (url: string, options: { loop: boolean; volume: number; time: number }) => AudioVoice | Promise<AudioVoice>
  setMaster: (volume: number) => void
  tick: (dt: number) => void
  dispose: () => void
}

type Fade = {
  from: number
  to: number
  elapsed: number
  duration: number
  stopAtEnd: boolean
}

type HoldItem =
  | { kind: 'player'; name: string }
  | { kind: 'oneshot'; id: number }

class ReusablePlay {
  sound: string | null = null
  loop = false
  volume = 1
  time = 0
  fade: Fade | null = null
  voice: AudioVoice | null = null
  paused = false
  wantPlay = false
  loadToken = 0

  constructor(readonly name: string) {}

  get playing(): boolean {
    return this.wantPlay && !this.paused
  }

  snapshot(): SavedAudioPlayer {
    return {
      name: this.name,
      sound: this.sound,
      loop: this.loop,
      volume: this.volume,
      time: this.voice?.time() ?? this.time,
      playing: this.playing,
      paused: this.paused
    }
  }
}

type OneShot = {
  id: number
  voice: AudioVoice
  volume: number
  paused: boolean
}

export class AudioEngine {
  volume = 1
  private readonly players = new Map<string, ReusablePlay>()
  private readonly oneshots = new Map<number, OneShot>()
  private nextOneShot = 1
  private hold: HoldItem[] | null = null
  private readonly lengths = new Map<string, number>()

  constructor(
    private readonly assets: () => Asset[],
    private readonly resolveUrl: (file: string) => string,
    private readonly backend: AudioBackend = createDefaultAudioBackend()
  ) {
    this.backend.setMaster(this.volume)
  }

  get holding(): boolean {
    return this.hold !== null
  }

  player(name: string): ReusablePlay {
    const key = name.trim()
    if (!key) throw new Error('game.audio expects a name.')
    const existing = this.players.get(key)
    if (existing) return existing
    const created = new ReusablePlay(key)
    this.players.set(key, created)
    return created
  }

  setSound(player: ReusablePlay, path: string | null): void {
    if (path === null || path === '') {
      this.stopPlayer(player)
      player.sound = null
      return
    }
    this.clip(path)
    const resume = player.playing || player.paused
    this.stopPlayer(player)
    player.sound = path
    if (resume) this.playPlayer(player)
  }

  playPlayer(player: ReusablePlay): void {
    if (!player.sound) throw new Error(`${player.name} has no sound.`)
    this.clip(player.sound)
    player.wantPlay = true
    player.paused = false
    player.time = 0
    player.fade = null
    this.startPlayer(player)
  }

  pausePlayer(player: ReusablePlay): void {
    if (!player.wantPlay || player.paused) return
    player.paused = true
    player.time = player.voice?.time() ?? player.time
    player.voice?.pause()
    this.dropHold({ kind: 'player', name: player.name })
  }

  resumePlayer(player: ReusablePlay): void {
    if (!player.paused) return
    player.paused = false
    player.wantPlay = true
    if (player.voice) player.voice.resume()
    else this.startPlayer(player)
  }

  stopPlayer(player: ReusablePlay): void {
    player.loadToken += 1
    player.wantPlay = false
    player.paused = false
    player.time = 0
    player.fade = null
    player.voice?.stop()
    player.voice = null
    this.dropHold({ kind: 'player', name: player.name })
  }

  setPlayerVolume(player: ReusablePlay, volume: number): void {
    player.volume = clampVolume(volume)
    player.fade = null
    player.voice?.setVolume(player.volume)
  }

  setPlayerLoop(player: ReusablePlay, loop: boolean): void {
    player.loop = loop
    player.voice?.setLoop(loop)
  }

  seekPlayer(player: ReusablePlay, time: number): void {
    if (!Number.isFinite(time)) throw new Error('time expects a number of seconds.')
    const duration = this.playerDuration(player)
    player.time = Math.min(duration, Math.max(0, time))
    player.voice?.seek(player.time)
  }

  fadePlayer(player: ReusablePlay, volume: number, seconds: number): void {
    if (!Number.isFinite(seconds) || seconds < 0) throw new Error('fade expects a time in seconds.')
    const to = clampVolume(volume)
    if (seconds === 0) {
      this.setPlayerVolume(player, to)
      if (to === 0) this.stopPlayer(player)
      return
    }
    player.fade = { from: player.volume, to, elapsed: 0, duration: seconds, stopAtEnd: to === 0 }
  }

  playerDuration(player: ReusablePlay): number {
    if (player.voice) return player.voice.duration()
    if (!player.sound) return 0
    const cached = this.lengths.get(player.sound)
    if (cached !== undefined) return cached
    const asset = this.clip(player.sound)
    return asset.duration
  }

  playSound(path: string, volume = 1): void {
    const asset = this.clip(path)
    if (!asset.file) throw new Error(`No audio file at "${path}".`)
    const id = this.nextOneShot
    this.nextOneShot += 1
    const level = clampVolume(volume)
    const url = this.resolveUrl(asset.file)
    const holdAtStart = this.hold
    this.takeVoice(this.backend.play(url, { loop: false, volume: level, time: 0 }), (voice) => {
      const shot: OneShot = { id, voice, volume: level, paused: false }
      this.oneshots.set(id, shot)
      if (this.hold && holdAtStart === null) {
        shot.paused = true
        voice.pause()
        this.hold.push({ kind: 'oneshot', id })
      }
    }, () => {
      this.oneshots.delete(id)
    })
  }

  setMaster(volume: number): void {
    this.volume = clampVolume(volume)
    this.backend.setMaster(this.volume)
  }

  pauseAudio(): void {
    if (this.hold) return
    const held: HoldItem[] = []
    for (const player of this.players.values()) {
      if (!player.playing) continue
      this.pausePlayer(player)
      held.push({ kind: 'player', name: player.name })
    }
    for (const shot of this.oneshots.values()) {
      if (shot.paused || shot.voice.ended()) continue
      shot.paused = true
      shot.voice.pause()
      held.push({ kind: 'oneshot', id: shot.id })
    }
    this.hold = held
  }

  resumeAudio(): void {
    const held = this.hold
    this.hold = null
    if (!held) return
    for (const item of held) {
      if (item.kind === 'player') {
        const player = this.players.get(item.name)
        if (player?.paused) this.resumePlayer(player)
      } else {
        const shot = this.oneshots.get(item.id)
        if (!shot || shot.voice.ended()) continue
        shot.paused = false
        shot.voice.resume()
      }
    }
  }

  stopAll(): void {
    this.hold = null
    for (const player of this.players.values()) this.stopPlayer(player)
    for (const shot of this.oneshots.values()) shot.voice.stop()
    this.oneshots.clear()
  }

  tick(dt: number): void {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0
    this.backend.tick(step)
    for (const player of this.players.values()) this.advancePlayer(player, step)
    for (const [id, shot] of this.oneshots) {
      if (shot.voice.ended()) this.oneshots.delete(id)
    }
    if (this.hold) {
      this.hold = this.hold.filter((item) => {
        if (item.kind === 'player') return this.players.get(item.name)?.paused === true
        const shot = this.oneshots.get(item.id)
        return Boolean(shot && !shot.voice.ended())
      })
    }
  }

  unlock(): void {
    this.backend.unlock()
  }

  capture(): SavedAudio {
    return {
      volume: this.volume,
      players: [...this.players.values()].map((player) => player.snapshot())
    }
  }

  restore(saved: SavedAudio | undefined): void {
    this.stopAll()
    this.players.clear()
    if (!saved) return
    this.setMaster(saved.volume)
    for (const item of saved.players) {
      const player = this.player(item.name)
      player.sound = item.sound
      player.loop = item.loop
      player.volume = clampVolume(item.volume)
      player.time = Math.max(0, item.time)
      if (item.playing || item.paused) {
        player.wantPlay = true
        player.paused = item.paused
        if (item.sound) this.startPlayer(player, item.time, item.paused)
      }
    }
  }

  dispose(): void {
    this.stopAll()
    this.players.clear()
    this.backend.dispose()
  }

  private clip(path: string): AudioAsset {
    const asset = findAssetByLocation(this.assets(), path, 'audio')
    if (!asset || asset.type !== 'audio') throw new Error(`No audio at "${path}".`)
    return asset
  }

  private startPlayer(player: ReusablePlay, time = player.time, paused = player.paused): void {
    if (!player.sound) return
    const asset = this.clip(player.sound)
    if (!asset.file) throw new Error(`No audio file at "${player.sound}".`)
    const token = ++player.loadToken
    const url = this.resolveUrl(asset.file)
    const holdAtStart = this.hold
    this.takeVoice(this.backend.play(url, { loop: player.loop, volume: player.volume, time }), (voice) => {
      if (token !== player.loadToken) {
        voice.stop()
        return
      }
      player.voice?.stop()
      player.voice = voice
      if (player.sound) this.lengths.set(player.sound, voice.duration())
      if (this.hold && holdAtStart === null && player.wantPlay && !player.paused) {
        player.paused = true
        player.time = voice.time()
        voice.pause()
        this.hold.push({ kind: 'player', name: player.name })
        return
      }
      if (paused || player.paused) {
        player.paused = true
        voice.pause()
      }
    }, () => {
      if (token !== player.loadToken) return
      player.wantPlay = false
      player.paused = false
      player.voice = null
    })
  }

  private takeVoice(started: AudioVoice | Promise<AudioVoice>, ok: (voice: AudioVoice) => void, fail: () => void): void {
    if (started instanceof Promise) {
      void started.then(ok).catch(fail)
      return
    }
    try {
      ok(started)
    } catch {
      fail()
    }
  }

  private advancePlayer(player: ReusablePlay, dt: number): void {
    if (player.fade && !player.paused) {
      player.fade.elapsed += dt
      const t = Math.min(1, player.fade.elapsed / player.fade.duration)
      player.volume = player.fade.from + (player.fade.to - player.fade.from) * t
      player.voice?.setVolume(player.volume)
      if (t >= 1) {
        const stop = player.fade.stopAtEnd
        player.fade = null
        if (stop) this.stopPlayer(player)
      }
    }
    if (player.voice?.ended() && !player.loop) this.stopPlayer(player)
    else if (player.voice) player.time = player.voice.time()
  }

  private dropHold(item: HoldItem): void {
    if (!this.hold) return
    this.hold = this.hold.filter((held) => held.kind !== item.kind || (held.kind === 'player' ? held.name !== (item as { name: string }).name : held.id !== (item as { id: number }).id))
  }
}

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) throw new Error('volume expects a number from 0 to 1.')
  return Math.min(1, Math.max(0, value))
}

export function createDefaultAudioBackend(): AudioBackend {
  if (typeof AudioContext !== 'undefined' || typeof (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined') {
    return createWebAudioBackend()
  }
  return createMemoryAudioBackend()
}

export function createMemoryAudioBackend(durations: Record<string, number> = {}): AudioBackend {
  const voices = new Set<MemoryVoice>()
  return {
    unlock() {},
    async load(url) {
      return { duration: durations[url] ?? 1 }
    },
    play(url, options) {
      const voice = new MemoryVoice(durations[url] ?? 1, options)
      voices.add(voice)
      return voice
    },
    setMaster() {},
    tick(dt) {
      for (const voice of voices) {
        voice.advance(dt)
        if (voice.ended()) voices.delete(voice)
      }
    },
    dispose() {
      for (const voice of voices) voice.stop()
      voices.clear()
    }
  }
}

class MemoryVoice implements AudioVoice {
  private position: number
  private loop: boolean
  private volume: number
  private live = true
  private held = false
  private finished = false

  constructor(private readonly length: number, options: { loop: boolean; volume: number; time: number }) {
    this.loop = options.loop
    this.volume = options.volume
    this.position = Math.max(0, options.time)
  }

  pause(): void {
    if (this.live) this.held = true
  }

  resume(): void {
    if (this.live) this.held = false
  }

  stop(): void {
    this.live = false
    this.held = false
    this.finished = true
  }

  setVolume(volume: number): void {
    this.volume = volume
  }

  setLoop(loop: boolean): void {
    this.loop = loop
  }

  seek(time: number): void {
    this.position = Math.min(this.length, Math.max(0, time))
  }

  time(): number {
    return this.position
  }

  duration(): number {
    return this.length
  }

  playing(): boolean {
    return this.live && !this.held && !this.finished
  }

  paused(): boolean {
    return this.live && this.held
  }

  ended(): boolean {
    return this.finished
  }

  advance(dt: number): void {
    if (!this.live || this.held || this.finished) return
    this.position += dt
    if (this.position < this.length) return
    if (this.loop && this.length > 0) {
      this.position = this.position % this.length
      return
    }
    this.position = this.length
    this.finished = true
    this.live = false
  }
}

export function createWebAudioBackend(): AudioBackend {
  const AudioContextCtor = typeof AudioContext !== 'undefined'
    ? AudioContext
    : (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  let context: AudioContext | null = null
  let master: GainNode | null = null
  const buffers = new Map<string, Promise<AudioBuffer>>()
  const voices = new Set<WebVoice>()

  const ctx = (): AudioContext => {
    if (!AudioContextCtor) throw new Error('Audio is not available.')
    if (!context) {
      context = new AudioContextCtor()
      master = context.createGain()
      master.connect(context.destination)
    }
    return context
  }

  const loadBuffer = (url: string): Promise<AudioBuffer> => {
    const existing = buffers.get(url)
    if (existing) return existing
    const pending = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error('Could not load that audio file.')
      const data = await response.arrayBuffer()
      return ctx().decodeAudioData(data.slice(0))
    })
    buffers.set(url, pending)
    return pending
  }

  return {
    unlock() {
      const audio = ctx()
      if (audio.state === 'suspended') void audio.resume()
    },
    async load(url) {
      const buffer = await loadBuffer(url)
      return { duration: buffer.duration }
    },
    async play(url, options) {
      this.unlock()
      const buffer = await loadBuffer(url)
      const voice = new WebVoice(ctx(), master ?? ctx().destination, buffer, options)
      voices.add(voice)
      voice.start()
      return voice
    },
    setMaster(volume) {
      ctx()
      if (master) master.gain.value = volume
    },
    tick() {
      for (const voice of voices) {
        if (voice.ended()) voices.delete(voice)
      }
    },
    dispose() {
      for (const voice of voices) voice.stop()
      voices.clear()
      buffers.clear()
      if (context) void context.close()
      context = null
      master = null
    }
  }
}

class WebVoice implements AudioVoice {
  private source: AudioBufferSourceNode | null = null
  private readonly gain: GainNode
  private offset = 0
  private startedAt = 0
  private loop: boolean
  private volume: number
  private held = false
  private live = false
  private finished = false

  constructor(
    private readonly context: AudioContext,
    destination: AudioNode,
    private readonly buffer: AudioBuffer,
    options: { loop: boolean; volume: number; time: number }
  ) {
    this.gain = context.createGain()
    this.gain.connect(destination)
    this.loop = options.loop
    this.volume = options.volume
    this.offset = Math.max(0, options.time)
    this.gain.gain.value = this.volume
  }

  start(): void {
    this.spawn(this.offset)
  }

  pause(): void {
    if (!this.live || this.held) return
    this.offset = this.time()
    this.held = true
    this.live = false
    this.halt()
  }

  resume(): void {
    if (!this.held || this.finished) return
    this.held = false
    this.spawn(this.offset)
  }

  stop(): void {
    this.held = false
    this.live = false
    this.finished = true
    this.halt()
  }

  setVolume(volume: number): void {
    this.volume = volume
    this.gain.gain.value = volume
  }

  setLoop(loop: boolean): void {
    this.loop = loop
    if (this.source) this.source.loop = loop
  }

  seek(time: number): void {
    const next = Math.min(this.buffer.duration, Math.max(0, time))
    this.offset = next
    if (this.live && !this.held) this.spawn(next)
  }

  time(): number {
    if (!this.live || this.held) return this.offset
    const elapsed = this.context.currentTime - this.startedAt
    const raw = this.offset + elapsed
    if (this.loop && this.buffer.duration > 0) return raw % this.buffer.duration
    return Math.min(this.buffer.duration, raw)
  }

  duration(): number {
    return this.buffer.duration
  }

  playing(): boolean {
    return this.live && !this.held && !this.finished
  }

  paused(): boolean {
    return this.held && !this.finished
  }

  ended(): boolean {
    return this.finished
  }

  private spawn(time: number): void {
    this.halt()
    const source = this.context.createBufferSource()
    source.buffer = this.buffer
    source.loop = this.loop
    source.connect(this.gain)
    source.onended = () => {
      if (this.source !== source || this.held || this.finished) return
      if (!this.loop) {
        this.live = false
        this.finished = true
      }
    }
    this.source = source
    this.offset = time
    this.startedAt = this.context.currentTime
    this.live = true
    this.held = false
    this.finished = false
    source.start(0, Math.min(time, Math.max(0, this.buffer.duration - 0.0001)))
  }

  private halt(): void {
    if (!this.source) return
    const source = this.source
    this.source = null
    source.onended = null
    try {
      source.stop()
    } catch {
      // The source may already have stopped.
    }
    source.disconnect()
  }
}
