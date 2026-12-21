import { describe, expect, it } from 'vitest'
import { createAsset } from './assets'
import { pathCatalog, pathSegmentEnd, pathSuggestions } from './pathSuggest'
import type { Asset, BookAsset } from './types'

function catalog(): ReturnType<typeof pathCatalog> {
  const town = createAsset('menu', 'Town', 'rooms/Town.menu.json', 'town')
  const confirm = createAsset('menu', 'Confirm', 'rooms/Confirm.menu.json', 'confirm')
  const title = createAsset('menu', 'Title', 'Title.menu.json', 'title')
  const hero = createAsset('image', 'Hero', 'characters/Hero.image.json', 'hero')
  const player = createAsset('composite', 'Player', 'Composites/Player.composite.json', 'player')
  const scene = createAsset('scene', 'Town', 'Scenes/Town.scene.json', 'scene')
  const tiles = createAsset('tileset', 'Ground', 'Tiles/Ground.tileset.json', 'tiles')
  const theme = createAsset('audio', 'Theme', 'music/Theme.audio.json', 'theme')
  const book = createAsset('book', 'Journal', 'Books/Journal.book.json', 'journal') as BookAsset
  book.chapters = [
    {
      id: 'chapter',
      name: 'Chapter',
      pages: [
        { id: 'page', name: 'Page', values: {}, blocks: [], script: '' },
        { id: 'next', name: 'Next', values: {}, blocks: [], script: '' }
      ]
    }
  ]
  return pathCatalog([town, confirm, title, hero, player, scene, tiles, theme, book] as Asset[])
}

describe('path strings', () => {
  const paths = catalog()

  it('completes the current folder, then the menu in that folder', () => {
    const folder = pathSuggestions('game.openMenu("ro', paths)
    expect(folder?.items.map((item) => item.insertText)).toEqual(['rooms/'])
    expect(folder?.from).toBe('game.openMenu("'.length)
    const menu = pathSuggestions('game.openMenu("rooms/T', paths)
    expect(menu?.items.map((item) => [item.insertText, item.detail])).toEqual([['Town', 'Menu']])
    expect(menu?.from).toBe('game.openMenu("rooms/'.length)
    expect(pathSuggestions('game.openMenu("rooms/', paths)?.items.map((item) => item.label)).toEqual(['Confirm', 'Town'])
  })

  it('keeps a menu at the project root beside the folders', () => {
    const items = pathSuggestions('game.openModal("', paths)
    expect(items?.items.map((item) => item.insertText)).toEqual(['rooms/', 'Title'])
  })

  it('uses the canonical folder name and does not add a second slash', () => {
    expect(pathSuggestions('game.openMenu("RO', paths)?.items[0]?.insertText).toBe('rooms/')
    expect(pathSuggestions('game.openMenu("rooms', paths, '/')?.items[0]?.insertText).toBe('rooms')
  })

  it('completes other path strings the same way', () => {
    expect(pathSuggestions('local hero = new.image("char', paths)?.items[0]?.insertText).toBe('characters/')
    expect(pathSuggestions('new.composite("Composites/', paths)?.items.map((item) => item.insertText)).toEqual(['Player'])
    expect(pathSuggestions('viewer.scene = "Scenes/t', paths)?.items[0]).toMatchObject({ insertText: 'Town', detail: 'Scene' })
    expect(pathSuggestions('tile.tileset = "Tiles/', paths)?.items[0]?.insertText).toBe('Ground')
    expect(pathSuggestions('reader:load("Books/', paths)?.items[0]).toMatchObject({ insertText: 'Journal', detail: 'Book' })
    expect(pathSuggestions('game.saveSlot(1, "characters/H', paths)?.items[0]?.insertText).toBe('Hero')
    expect(pathSuggestions('game.playSound("music/T', paths)?.items[0]).toMatchObject({ insertText: 'Theme', detail: 'Audio' })
    expect(pathSuggestions('theme.sound = "music/', paths)?.items[0]?.insertText).toBe('Theme')
    expect(pathSuggestions('map:setTile(1, 2, "Ti', paths)?.items[0]?.insertText).toBe('Tiles/')
    expect(pathSuggestions('book:openPage("Ch', paths)?.items[0]?.insertText).toBe('Chapter/')
    expect(pathSuggestions('reader:load(book, "Chapter/N', paths)?.items.map((item) => item.insertText)).toEqual(['Next'])
  })

  it('leaves ordinary strings alone', () => {
    expect(pathSuggestions('print("hello', paths)).toBeNull()
    expect(pathSuggestions('label.text = "Hello', paths)).toBeNull()
    expect(pathSuggestions('-- game.openMenu("rooms', paths)).toBeNull()
    expect(pathSuggestions('game.openMenu("rooms/Town")\nprint("ro', paths)).toBeNull()
  })

  it('replaces the whole current name, including the part after the cursor', () => {
    const source = 'game.openMenu("rooms/Town")'
    const cursor = 'game.openMenu("rooms/To'.length
    expect(pathSegmentEnd(source, cursor)).toBe(source.indexOf('")'))
  })
})
