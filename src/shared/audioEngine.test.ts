import { describe, expect, it } from 'vitest'
import { AudioEngine, createMemoryAudioBackend } from './audioEngine'
import type { AudioAsset } from './types'

function clip(id: string, name: string, file: string, duration = 2): AudioAsset {
  return { id, type: 'audio', name, relativePath: `${name}.audio.json`, file, duration, format: 'wav' }
}

function engine(assets: AudioAsset[], durations: Record<string, number> = {}): AudioEngine {
  return new AudioEngine(() => assets, (file) => file, createMemoryAudioBackend(durations))
}

describe('audio engine', () => {
  const theme = clip('theme', 'Theme', 'Theme.wav', 4)
  const click = clip('click', 'Click', 'Click.wav', 1)

  it('plays a reusable player and a one-shot', () => {
    const audio = engine([theme, click], { 'Theme.wav': 4, 'Click.wav': 1 })
    const player = audio.player('theme')
    audio.setSound(player, 'Theme')
    audio.setPlayerLoop(player, true)
    audio.playPlayer(player)
    audio.playSound('Click', 0.5)
    expect(player.playing).toBe(true)
    audio.tick(0.5)
    expect(player.time).toBeCloseTo(0.5)
    audio.tick(1)
    expect(player.playing).toBe(true)
    audio.stopPlayer(player)
    expect(player.playing).toBe(false)
  })

  it('fades to silence and then stops', () => {
    const audio = engine([theme], { 'Theme.wav': 4 })
    const player = audio.player('theme')
    audio.setSound(player, 'Theme')
    audio.playPlayer(player)
    audio.fadePlayer(player, 0, 1)
    audio.tick(0.5)
    expect(player.volume).toBeCloseTo(0.5)
    expect(player.playing).toBe(true)
    audio.tick(0.5)
    expect(player.playing).toBe(false)
    expect(player.volume).toBe(0)
  })

  it('resumes only the plays that pauseAudio held', () => {
    const audio = engine([theme, click], { 'Theme.wav': 4, 'Click.wav': 1 })
    const music = audio.player('theme')
    const sting = audio.player('sting')
    audio.setSound(music, 'Theme')
    audio.setSound(sting, 'Click')
    audio.playPlayer(music)
    audio.playPlayer(sting)
    audio.pausePlayer(sting)
    audio.pauseAudio()
    expect(music.paused).toBe(true)
    expect(sting.paused).toBe(true)
    audio.playSound('Click')
    audio.resumeAudio()
    expect(music.playing).toBe(true)
    expect(sting.paused).toBe(true)
    audio.pauseAudio()
    audio.pauseAudio()
    audio.resumeAudio()
    expect(music.playing).toBe(true)
    audio.resumeAudio()
    expect(music.playing).toBe(true)
  })

  it('keeps a fade in place while audio is held', () => {
    const audio = engine([theme], { 'Theme.wav': 4 })
    const player = audio.player('theme')
    audio.setSound(player, 'Theme')
    audio.playPlayer(player)
    audio.fadePlayer(player, 0, 1)
    audio.tick(0.25)
    audio.pauseAudio()
    audio.tick(0.5)
    expect(player.volume).toBeCloseTo(0.75)
    audio.resumeAudio()
    audio.tick(0.75)
    expect(player.playing).toBe(false)
  })

  it('captures and restores reusable players', () => {
    const audio = engine([theme], { 'Theme.wav': 4 })
    const player = audio.player('theme')
    audio.setSound(player, 'Theme')
    audio.setPlayerLoop(player, true)
    audio.playPlayer(player)
    audio.tick(1)
    const saved = audio.capture()
    audio.stopAll()
    audio.restore(saved)
    const restored = audio.player('theme')
    expect(restored.sound).toBe('Theme')
    expect(restored.loop).toBe(true)
    expect(restored.playing).toBe(true)
    expect(restored.time).toBeCloseTo(1)
  })
})
