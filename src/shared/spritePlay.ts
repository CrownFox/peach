/**
 * Showing a sprite component: which animation and frame it is on, where it lands,
 * what gets drawn, and how time advances. Shared by the editor, play, and export.
 */
import type { ComponentOverride } from './overrides'
import { findAssetByLocation } from './refs'
import { animationByName, startingAnimation } from './sprites'
import type { TileStamp } from './tiles'
import type { Asset, MenuComponent, SpriteAnimation, SpriteAsset, SpriteComponent } from './types'

type Box = { x: number; y: number; width: number; height: number }

export type SpritePlayback = { frame: number; time: number; playing: boolean; finished: boolean }

export type SpriteView = SpritePlayback & {
  sprite: SpriteAsset
  /** The animation whose canvas the component's width and height describe. */
  reference: SpriteAnimation | null
  animation: SpriteAnimation | null
  flipX: boolean
  flipY: boolean
}

export function componentSprite(assets: Iterable<Asset>, component: SpriteComponent, override: ComponentOverride | undefined): SpriteAsset | null {
  if (override && override.spriteRef !== undefined) {
    const found = override.spriteRef ? findAssetByLocation(assets, override.spriteRef, 'sprite') : null
    return found?.type === 'sprite' ? found : null
  }
  if (!component.spriteId) return null
  for (const asset of assets) {
    if (asset.id === component.spriteId) return asset.type === 'sprite' ? asset : null
  }
  return null
}

export function spriteView(component: SpriteComponent, override: ComponentOverride | undefined, assets: Iterable<Asset>): SpriteView | null {
  const sprite = componentSprite(assets, component, override)
  if (!sprite) return null
  const reference = startingAnimation(sprite, override?.spriteRef !== undefined ? null : component.animationId)
  const animation = (override?.animation !== undefined ? animationByName(sprite, override.animation) : null) ?? reference
  const last = Math.max(0, (animation?.frames.length ?? 0) - 1)
  return {
    sprite,
    reference,
    animation,
    frame: Math.min(last, Math.max(0, override?.frame ?? 0)),
    time: override?.frameTime ?? 0,
    playing: override?.playing ?? component.playOnOpen,
    finished: override?.finished ?? false,
    flipX: override?.flipX ?? component.flipX,
    flipY: override?.flipY ?? component.flipY
  }
}

/** Advances by `elapsedMs`. An animation with loop off stops on its final frame and reports finished. */
export function advancePlayback(animation: SpriteAnimation, state: SpritePlayback, elapsedMs: number): SpritePlayback {
  const count = animation.frames.length
  if (!state.playing || state.finished || count === 0 || !(animation.fps > 0) || !(elapsedMs > 0)) return state
  const duration = 1000 / animation.fps
  const total = state.time + elapsedMs
  const steps = Math.floor(total / duration + 1e-6)
  const time = Math.max(0, total - steps * duration)
  if (steps <= 0) return { ...state, time }
  const frame = state.frame + steps
  if (animation.loop) return { frame: frame % count, time, playing: true, finished: false }
  if (frame >= count) return { frame: count - 1, time: 0, playing: false, finished: true }
  return { ...state, frame, time }
}

/** Playback on a frame as it is reached. `looped` marks the wrap back to the first frame. */
export type PlaybackStep = SpritePlayback & { looped: boolean }

/**
 * Every frame reached during `elapsedMs`, in order, so a slow tick misses none.
 * An animation with loop off ends with one finished step. `advancePlayback` gives the end state.
 */
export function playbackSteps(animation: SpriteAnimation, state: SpritePlayback, elapsedMs: number): PlaybackStep[] {
  const count = animation.frames.length
  if (!state.playing || state.finished || count === 0 || !(animation.fps > 0) || !(elapsedMs > 0)) return []
  const duration = 1000 / animation.fps
  const total = state.time + elapsedMs
  const passed = Math.floor(total / duration + 1e-6)
  const time = Math.max(0, total - passed * duration)
  const steps: PlaybackStep[] = []
  let frame = state.frame
  for (let step = 0; step < passed; step += 1) {
    frame += 1
    const looped = frame >= count
    if (looped && !animation.loop) {
      steps.push({ frame: count - 1, time: 0, playing: false, finished: true, looped: false })
      break
    }
    if (looped) frame = 0
    steps.push({ frame, time, playing: true, finished: false, looped })
  }
  return steps
}

/**
 * The box an animation covers. `span.x` and `span.y` are where the origin sits, and
 * `span.width` and `span.height` size the reference animation. A negative width or
 * height in the result means the picture is mirrored around the origin.
 */
export function spritePlacement(
  span: Box,
  reference: SpriteAnimation | null,
  animation: SpriteAnimation | null,
  flipX: boolean,
  flipY: boolean
): Box {
  if (!reference || !animation || !(reference.width > 0) || !(reference.height > 0) || !(animation.width > 0)) return span
  const scaleX = (span.width / reference.width) * (flipX ? -1 : 1)
  const scaleY = (span.height / reference.height) * (flipY ? -1 : 1)
  return {
    x: span.x - animation.originX * scaleX,
    y: span.y - animation.originY * scaleY,
    width: animation.width * scaleX,
    height: animation.height * scaleY
  }
}

/** The inverse of `spritePlacement` for the reference animation: a box on the canvas back to stored values. */
export function spriteSpan(visual: Box, reference: SpriteAnimation | null, flipX: boolean, flipY: boolean): Box {
  if (!reference || !(reference.width > 0) || !(reference.height > 0)) return visual
  const left = Math.min(visual.x, visual.x + visual.width)
  const top = Math.min(visual.y, visual.y + visual.height)
  const width = Math.abs(visual.width)
  const height = Math.abs(visual.height)
  const mirroredX = visual.width < 0 !== flipX
  const mirroredY = visual.height < 0 !== flipY
  const originX = (mirroredX ? reference.width - reference.originX : reference.originX) * (width / reference.width)
  const originY = (mirroredY ? reference.height - reference.originY : reference.originY) * (height / reference.height)
  return { x: left + originX, y: top + originY, width: visual.width, height: visual.height }
}

/**
 * Where `x` and `y` go so that a child of a frame fills its slot. A sprite's `x` and `y`
 * mark its origin; every other component starts at the slot's top left.
 */
export function frameAnchor(component: MenuComponent, override: ComponentOverride | undefined, place: Box, assets: Iterable<Asset>): { x: number; y: number } {
  if (component.type !== 'sprite') return { x: place.x, y: place.y }
  const view = spriteView(component, override, assets)
  if (!view) return { x: place.x, y: place.y }
  const anchored = spriteSpan({ x: place.x, y: place.y, width: place.width, height: place.height }, view.reference, view.flipX, view.flipY)
  return { x: anchored.x, y: anchored.y }
}

/** The box a sprite component covers right now. Other shapes are returned as given. */
export function spriteBox(component: SpriteComponent, override: ComponentOverride | undefined, span: Box, assets: Iterable<Asset>): Box {
  const view = spriteView(component, override, assets)
  return view ? spritePlacement(span, view.reference, view.animation, view.flipX, view.flipY) : span
}

/**
 * Cell drawing for one frame, in canvas pixels. The transparent last stamp sizes
 * the drawing to the whole canvas. Null when the frame has no picture.
 */
export function spriteStamps(sprite: SpriteAsset, animation: SpriteAnimation, index: number): { imagePath: string; stamps: TileStamp[] } | null {
  const frame = animation.frames[index]
  const picture = frame ? sprite.pictures.find((item) => item.id === frame.pictureId) : undefined
  if (!frame || !picture?.file) return null
  const left = Math.max(0, frame.offsetX)
  const top = Math.max(0, frame.offsetY)
  const right = Math.min(animation.width, frame.offsetX + frame.width)
  const bottom = Math.min(animation.height, frame.offsetY + frame.height)
  const stamps: TileStamp[] = []
  if (right > left && bottom > top) {
    stamps.push({
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      crop: { x: frame.x + left - frame.offsetX, y: frame.y + top - frame.offsetY, width: right - left, height: bottom - top },
      imagePath: picture.file
    })
  }
  stamps.push({ x: 0, y: 0, width: animation.width, height: animation.height, crop: { x: 0, y: 0, width: 0, height: 0 }, imagePath: null })
  return { imagePath: picture.file, stamps }
}

/**
 * Keeps placed sprites the same size on screen after their sprite asset changes, by
 * updating `width` and `height` when the starting animation's canvas changes.
 * Returns true when a component was changed.
 */
export function rescaleSpriteComponents(components: MenuComponent[], before: SpriteAsset, after: SpriteAsset): boolean {
  let changed = false
  for (const component of components) {
    if ('children' in component) {
      changed = rescaleSpriteComponents(component.children, before, after) || changed
      continue
    }
    if (component.type !== 'sprite' || component.spriteId !== after.id) continue
    const next = startingAnimation(after, component.animationId)
    if (!next || !(next.width > 0) || !(next.height > 0)) continue
    const previous = startingAnimation(before, component.animationId)
    const sized = previous !== null && previous.width > 0 && previous.height > 0
    if (sized && previous.width === next.width && previous.height === next.height) continue
    const width = sized ? (component.width * next.width) / previous.width : next.width * Math.sign(component.width || 1)
    const height = sized ? (component.height * next.height) / previous.height : next.height * Math.sign(component.height || 1)
    component.width = Math.round(width * 1000) / 1000
    component.height = Math.round(height * 1000) / 1000
    changed = true
  }
  return changed
}
