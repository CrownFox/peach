import { describe, expect, it } from 'vitest'
import { assetDocument, createAsset, createMenuComponent, createSpriteAsset, parseAsset, planDuplicate } from './assets'
import { headerImageSize } from './imageSize'
import { intrinsicSize } from './intrinsicSize'
import { PlaySession } from './playSession'
import { memorySavePort } from './saves'
import { buildScene } from './scene'
import { advancePlayback, rescaleSpriteComponents, spriteBox, spriteSpan, spriteStamps } from './spritePlay'
import {
  createSpriteAnimation,
  duplicateFrame,
  emptyCells,
  fitKey,
  importSpriteFrames,
  insertFrames,
  moveFrame,
  pendingFit,
  removeFrame,
  resizeCanvas,
  setFrameEvent,
  sheetCells,
  sheetGroups,
  type FrameSource
} from './sprites'
import type { Asset, MenuAsset, MenuComponent, SceneAsset, SpriteAsset, SpriteComponent, SpritePicture } from './types'

function source(width: number, height: number, x = 0, pictureId = 'sheet'): FrameSource {
  return { pictureId, x, y: 0, width, height }
}

const sheet: SpritePicture = { id: 'sheet', file: 'sprites/Hero.png', width: 64, height: 32 }

/** `idle` has two 16×16 frames and loops. `wave` has three and plays once. */
function hero(): SpriteAsset {
  let count = 0
  const ids = (): string => `id${(count += 1)}`
  const idle = { ...insertFrames(createSpriteAnimation('idle', 'idle'), [source(16, 16), source(16, 16, 16)], {}, undefined, ids), originX: 8, originY: 16, fps: 10 }
  const wave = { ...insertFrames(createSpriteAnimation('wave', 'wave'), [source(16, 16), source(16, 16, 16), source(16, 16, 32)], {}, undefined, ids), fps: 10, loop: false }
  return { ...createSpriteAsset('hero', 'Hero', 'sprites/Hero.sprite.json'), animations: [idle, wave], defaultAnimationId: 'idle', pictures: [sheet] }
}

function placed(handle = 'guy', change: Partial<SpriteComponent> = {}): SpriteComponent {
  const component = createMenuComponent('sprite', []) as SpriteComponent
  return { ...component, id: handle, handle, spriteId: 'hero', x: 100, y: 100, width: 32, height: 32, ...change }
}

function menu(components: MenuComponent[], script = ''): MenuAsset {
  return { id: 'main', type: 'menu', name: 'Main', relativePath: 'Main.menu.json', width: 880, height: 495, gridSize: 16, snapToGrid: false, scriptId: null, script, components }
}

function start(assets: Asset[]): PlaySession {
  const session = new PlaySession()
  session.assetsOf = () => assets
  session.reset('main')
  return session
}

const errors = (session: PlaySession): string[] => session.logs.filter((entry) => entry.tone === 'error').map((entry) => entry.text)
const printed = (session: PlaySession): string[] => session.logs.filter((entry) => entry.tone !== 'error').map((entry) => entry.text)

describe('sprite canvas', () => {
  it('takes the size of the first frame and centers smaller ones', () => {
    const animation = insertFrames(createSpriteAnimation('a'), [source(16, 24), source(8, 8)])
    expect([animation.width, animation.height]).toEqual([16, 24])
    expect(animation.frames[1]).toMatchObject({ offsetX: 4, offsetY: 8 })
  })

  it('asks about a bigger frame, then grows with the origin on the same pixel', () => {
    const first = { ...insertFrames(createSpriteAnimation('a'), [source(16, 16)]), originX: 3, originY: 5 }
    expect(pendingFit(first, [source(32, 16)], {})).toMatchObject({ width: 32, height: 16, canvasWidth: 16, index: 0 })
    expect(insertFrames(first, [source(32, 16)]).frames).toHaveLength(1)
    const grown = insertFrames(first, [source(32, 16)], { [fitKey(32, 16)]: { mode: 'resize' } })
    expect([grown.width, grown.originX, grown.originY, grown.frames[0]?.offsetX]).toEqual([32, 11, 5, 8])
  })

  it('clips a bigger frame to the chosen window and leaves the canvas alone', () => {
    const first = insertFrames(createSpriteAnimation('a'), [source(16, 16)])
    const clipped = insertFrames(first, [source(32, 16, 0)], { [fitKey(32, 16)]: { mode: 'clip', x: 99, y: 4 } })
    expect(clipped.width).toBe(16)
    expect(clipped.frames[1]).toMatchObject({ x: 16, y: 0, width: 16, height: 16 })
    expect(resizeCanvas(clipped, 20, 16).frames[1]).toMatchObject({ offsetX: 2 })
  })

  it('moves a frame between animations and drops unused pictures', () => {
    const sprite = hero()
    const moved = moveFrame(sprite, 'idle', sprite.animations[0]!.frames[0]!.id, 'wave')
    expect(moved.animations.map((item) => item.frames.length)).toEqual([1, 4])
    let empty = sprite
    for (const animation of sprite.animations) for (const frame of animation.frames) empty = removeFrame(empty, animation.id, frame.id)
    expect(empty.pictures).toEqual([])
  })
})

describe('sprite sheets', () => {
  it('cuts whole cells, finds transparent ones, and groups by row', () => {
    const cells = sheetCells(5, 4, 2, 2)
    expect(cells.map((cell) => [cell.x, cell.y])).toEqual([[0, 0], [2, 0], [0, 2], [2, 2]])
    const rgba = new Uint8Array(5 * 4 * 4)
    rgba[3] = 255
    rgba[(2 * 5 + 3) * 4 + 3] = 255
    expect(emptyCells(rgba, 5, cells)).toEqual([1, 2])
    expect(sheetGroups(cells, new Set([1, 2]), 'rows').map((row) => row.length)).toEqual([1, 1])
    expect(sheetGroups(cells, new Set([0, 1]), 'rows')).toHaveLength(1)
    expect(sheetGroups(cells, new Set(), 'one')).toHaveLength(1)
  })

  it('imports rows as numbered animations or appends to one', () => {
    const empty = createSpriteAsset('s', 'S', 'S.sprite.json')
    const rows = importSpriteFrames(empty, [sheet], [[source(16, 16)], [source(16, 16, 16)]], { kind: 'animations' })
    expect(rows.sprite.animations.map((item) => item.name)).toEqual(['Animation 1', 'Animation 2'])
    expect(rows.sprite.defaultAnimationId).toBe(rows.animationId)
    const more = importSpriteFrames(rows.sprite, [], [[source(16, 16)]], { kind: 'frames', animationId: rows.animationId! })
    expect(more.sprite.animations[0]?.frames).toHaveLength(2)
  })
})

describe('sprite assets', () => {
  it('round trips through its file', () => {
    const sprite = hero()
    expect(parseAsset(assetDocument(sprite), sprite.relativePath)).toEqual(sprite)
    expect(createAsset('sprite', 'New', 'New.sprite.json')).toMatchObject({ animations: [], pictures: [] })
  })

  it('plans a duplicate that copies the pictures', () => {
    const sprite = hero()
    const plan = planDuplicate({ assets: [sprite], targetPath: sprite.relativePath, siblingStems: ['Hero'] })
    const copy = plan.assets[0] as SpriteAsset
    expect(copy.pictures[0]?.file).not.toBe(sheet.file)
    expect(plan.copies.map((item) => item.fromRelative)).toEqual([sheet.file])
    expect(copy.pictures[0]?.file).toBe(plan.copies[0]?.toRelative)
  })

  it('reads GIF sizes from the header', () => {
    expect(headerImageSize(new Uint8Array([71, 73, 70, 56, 57, 97, 40, 0, 30, 0]))).toEqual({ width: 40, height: 30 })
    expect(headerImageSize(new Uint8Array([1, 2, 3]))).toBeNull()
  })
})

describe('sprite placement', () => {
  it('puts the origin at x and y, mirrors around it, and converts back', () => {
    const sprite = hero()
    const span = { x: 100, y: 100, width: 32, height: 32 }
    expect(spriteBox(placed(), undefined, span, [sprite])).toEqual({ x: 84, y: 68, width: 32, height: 32 })
    const flipped = spriteBox(placed('guy', { flipX: true }), undefined, span, [sprite])
    expect(flipped).toEqual({ x: 116, y: 68, width: -32, height: 32 })
    expect(spriteSpan({ x: 84, y: 68, width: 32, height: 32 }, sprite.animations[0]!, true, false)).toEqual(span)
  })

  it('draws the current frame on the whole canvas', () => {
    const sprite = hero()
    expect(spriteStamps(sprite, sprite.animations[0]!, 1)?.stamps[0]).toMatchObject({ width: 16, crop: { x: 16, y: 0, width: 16 } })
    const [node] = buildScene(menu([placed()]), [sprite])
    expect(node).toMatchObject({ kind: 'image', imagePath: sheet.file, crisp: true })
    expect(node?.sheet).toHaveLength(2)
    expect(intrinsicSize(placed(), [sprite])).toEqual({ width: 16, height: 16 })
  })

  it('keeps the same pixel scale when the canvas changes', () => {
    const before = hero()
    const after = { ...before, animations: before.animations.map((item) => resizeCanvas(item, 32, 16)) }
    const components = [placed()]
    expect(rescaleSpriteComponents(components, before, after)).toBe(true)
    expect([components[0]?.width, components[0]?.height]).toEqual([64, 32])
  })
})

describe('sprite playback', () => {
  it('loops, or holds the final frame and reports finished', () => {
    const [idle, wave] = hero().animations
    const from = { frame: 0, time: 0, playing: true, finished: false }
    expect(advancePlayback(idle!, from, 250)).toMatchObject({ frame: 0, time: 50 })
    expect(advancePlayback(wave!, from, 1000)).toEqual({ frame: 2, time: 0, playing: false, finished: true })
  })

  it('advances on the tick and holds while paused', () => {
    const session = start([menu([placed()]), hero()])
    session.tick(100)
    expect(session.currentOverrides().guy?.frame).toBe(1)
    session.pausePlay()
    session.tick(100)
    expect(session.currentOverrides().guy?.frame).toBe(1)
    session.resumePlay()
    session.tick(100)
    expect(session.currentOverrides().guy?.frame).toBe(0)
  })

  it('gives scripts the animation, frame, and playback', () => {
    const script = `function onLoad()
      local guy = game.currentMenu.guy
      print(guy.sprite .. " " .. guy.animation .. " " .. guy.frame .. " " .. tostring(guy.playing))
      guy.animation = "wave"
      guy.frame = 2
      guy.flipX = true
      guy:stop()
      print(guy.animation .. " " .. guy.frame .. " " .. tostring(guy.playing) .. " " .. tostring(guy.flipX))
      print(tostring(pcall(function() guy.animation = "missing" end)) .. " " .. guy.animation)
      print(tostring(pcall(function() guy.frame = 4 end)))
      print(tostring(pcall(function() guy.finished = true end)))
      guy:resume()
    end`
    const session = start([menu([placed()], script), hero()])
    expect(errors(session)).toEqual([])
    expect(printed(session)).toEqual(['sprites/Hero idle 1 true', 'wave 2 false true', 'false wave', 'false', 'false'])
    session.tick(500)
    expect(session.currentOverrides().guy).toMatchObject({ animation: 'wave', frame: 2, finished: true, playing: false })
  })

  it('starts over when nil returns the animation to the editor choice', () => {
    const script = `function onLoad()
      local guy = game.currentMenu.guy
      guy.animation = "wave"
      guy.frame = 3
      guy.animation = nil
      print(guy.animation .. " " .. guy.frame)
      print(tostring(pcall(function() guy.playing = nil end)))
    end`
    const session = start([menu([placed()], script), hero()])
    expect(errors(session)).toEqual([])
    expect(printed(session)).toEqual(['idle 1', 'false'])
  })

  it('adds sprites from scripts and runs onInteract', () => {
    const script = `function onLoad()
      local extra = self.new.sprite("sprites/Hero", "extra")
      extra.animation = "wave"
    end`
    const clicked = placed()
    clicked.script = `function onInteract() self:start() print("clicked " .. self.type) end`
    const session = start([menu([clicked], script), hero()])
    session.activate('guy')
    session.tick(100)
    expect(errors(session)).toEqual([])
    expect(printed(session)).toEqual(['clicked sprite'])
    const added = Object.values(session.addedPieces()).flat()
    expect(added.map((item) => item.handle)).toEqual(['extra'])
    expect(session.currentOverrides()[added[0]!.id]?.frame).toBe(1)
  })

  it('animates sprites in scenes and keeps them in a save', () => {
    const scene: SceneAsset = { id: 'town', type: 'scene', name: 'Town', relativePath: 'Town.scene.json', width: 320, height: 180, gridSize: 16, snapToGrid: false, persistent: false, scriptId: null, script: '', components: [placed('walker')] }
    const camera = createMenuComponent('sceneViewer', [])
    camera.id = 'camera'
    camera.handle = 'camera'
    if (camera.type === 'sceneViewer') camera.sceneId = 'town'
    const save = createMenuComponent('sprite', []) as SpriteComponent
    Object.assign(save, { id: 'save', handle: 'save', spriteId: 'hero', script: 'function onInteract() game.saveSlot(1) end' })
    const load = createMenuComponent('sprite', []) as SpriteComponent
    Object.assign(load, { id: 'load', handle: 'load', spriteId: 'hero', script: 'function onInteract() game.loadSlot(1) end' })
    const port = memorySavePort()
    const assets = [menu([camera, save, load]), scene, hero()]
    const session = new PlaySession()
    session.attachSaves(port)
    session.assetsOf = () => assets
    session.reset('main')
    session.tick(100)
    expect(session.currentOverrides()['scene:town/walker']?.frame).toBe(1)
    session.activate('save')
    const again = new PlaySession()
    again.attachSaves(port)
    again.assetsOf = () => assets
    again.reset('main')
    again.activate('load')
    expect(errors(again)).toEqual([])
    expect(again.currentOverrides()['scene:town/walker']?.frame).toBe(1)
  })
})

describe('sprite events', () => {
  const handlers = `function onFrame(frame, animation) print("frame " .. animation .. " " .. frame) end
    function onFrameEvent(event) print("event " .. event .. " " .. self.frame) end
    function onLoop(animation) print("loop " .. animation) end
    function onFinish(animation) print("finish " .. animation) end`

  /** `hero` with "step" on the second idle frame and "hit" on the second wave frame. */
  function marked(): SpriteAsset {
    const sprite = hero()
    const [idle, wave] = sprite.animations
    return { ...sprite, animations: [setFrameEvent(idle!, idle!.frames[1]!.id, ' step '), setFrameEvent(wave!, wave!.frames[1]!.id, 'hit')] }
  }

  const scripted = (script: string, change: Partial<SpriteComponent> = {}): PlaySession =>
    start([menu([placed('guy', { script, ...change })]), marked()])

  it('reports the first frame, then every frame a slow tick passes', () => {
    const session = scripted(handlers)
    session.tick(10)
    expect(printed(session)).toEqual(['frame idle 1'])
    session.tick(300)
    expect(printed(session).slice(1)).toEqual(['frame idle 2', 'event step 2', 'loop idle', 'frame idle 1', 'frame idle 2', 'event step 2'])
    expect(errors(session)).toEqual([])
  })

  it('finishes once, after the last frame has had its time', () => {
    const session = scripted(handlers, { animationId: 'wave' })
    session.tick(250)
    expect(printed(session)).toEqual(['frame wave 1', 'frame wave 2', 'event hit 2', 'frame wave 3'])
    session.tick(100)
    session.tick(100)
    expect(printed(session).slice(4)).toEqual(['finish wave'])
  })

  it('stays quiet until a held sprite plays, and when a script sets the frame', () => {
    const session = scripted(`${handlers}
      function onInteract() if self.playing then self.frame = 2 else self:resume() end end`, { playOnOpen: false })
    session.tick(100)
    expect(printed(session)).toEqual([])
    session.activate('guy')
    session.tick(10)
    expect(printed(session)).toEqual(['frame idle 1'])
    session.activate('guy')
    session.tick(10)
    expect(printed(session)).toEqual(['frame idle 1'])
  })

  it('holds on the frame where a handler stops it', () => {
    const session = scripted(`function onFrame(frame) print(frame) if frame == 2 then self:stop() end end
      function onFrameEvent(event) print(event) end`, { animationId: 'wave' })
    session.tick(500)
    session.tick(500)
    expect(printed(session)).toEqual(['1', '2', 'hit'])
    expect(session.currentOverrides().guy).toMatchObject({ frame: 1, playing: false, finished: false })
  })

  it('drops the rest of an animation when a handler switches away', () => {
    const session = scripted(`${handlers}
      function onFrame(frame, animation) print("frame " .. animation .. " " .. frame) if animation == "wave" and frame == 2 then self.animation = "idle" end end`, { animationId: 'wave' })
    session.tick(500)
    expect(printed(session)).toEqual(['frame wave 1', 'frame wave 2'])
    session.tick(10)
    expect(printed(session).slice(2)).toEqual(['frame idle 1'])
  })

  it('writes a failing handler once and keeps the others', () => {
    const session = scripted(`function onFrame() error("broken") end
      function onFrameEvent(event) print(event) end`)
    session.tick(300)
    session.tick(300)
    expect(errors(session)).toHaveLength(1)
    expect(printed(session)).toEqual(['step', 'step', 'step'])
  })

  it('takes handlers from another script, including on an added sprite', () => {
    const script = `function onLoad()
      local extra = self.new.sprite("sprites/Hero", "extra")
      extra.animation = "wave"
      function extra.onFinish(animation) print("done " .. animation) extra:remove() end
    end`
    const session = start([menu([], script), marked()])
    session.tick(500)
    session.tick(500)
    expect(errors(session)).toEqual([])
    expect(printed(session)).toEqual(['done wave'])
    expect(Object.values(session.addedPieces()).flat()).toEqual([])
  })

  it('stops reporting once a handler opens another menu', () => {
    const script = `function onFrame(frame) print(frame) game.openMenu("Other") end`
    const other: MenuAsset = { ...menu([]), id: 'other', name: 'Other', relativePath: 'Other.menu.json', script: 'function onUpdate() print("update") end' }
    const session = start([menu([placed('guy', { script }), placed('pal', { script })]), other, marked()])
    session.tick(300)
    expect(errors(session)).toEqual([])
    expect(printed(session)).toEqual(['1'])
  })

  it('runs events for sprites in a scene', () => {
    const scene: SceneAsset = { id: 'town', type: 'scene', name: 'Town', relativePath: 'Town.scene.json', width: 320, height: 180, gridSize: 16, snapToGrid: false, persistent: true, scriptId: null, script: '', components: [placed('walker', { script: 'function onFrameEvent(event) print(event) end' })] }
    const camera = createMenuComponent('sceneViewer', [])
    camera.id = 'camera'
    camera.handle = 'camera'
    if (camera.type === 'sceneViewer') camera.sceneId = 'town'
    const session = start([menu([camera]), scene, marked()])
    session.tick(150)
    expect(errors(session)).toEqual([])
    expect(printed(session)).toEqual(['step'])
  })

  it('keeps a frame event through saving, duplicating, and moving', () => {
    const sprite = marked()
    const loaded = parseAsset(JSON.parse(JSON.stringify(assetDocument(sprite))), sprite.relativePath) as SpriteAsset
    expect(loaded.animations[0]?.frames.map((frame) => frame.event)).toEqual([undefined, 'step'])
    const idle = loaded.animations[0]!
    expect(duplicateFrame(idle, idle.frames[1]!.id, 'copy').frames[2]?.event).toBe('step')
    expect(moveFrame(loaded, 'idle', idle.frames[1]!.id, 'wave').animations[1]?.frames.at(-1)?.event).toBe('step')
    expect('event' in setFrameEvent(idle, idle.frames[1]!.id, '  ').frames[1]!).toBe(false)
  })
})
