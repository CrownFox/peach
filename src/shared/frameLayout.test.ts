import { describe, expect, it } from 'vitest'
import { createGridFrameComponent, createLabelComponent, createVerticalFrameComponent } from './assets'
import { layoutFrame, moveCell, nextCell } from './frameLayout'

const box = { id: 'a', width: 20, height: 10, row: 1, column: 1 }

describe('frame layout', () => {
  it('stretches a vertical child across the frame and keeps its height', () => {
    const frame = createVerticalFrameComponent([])
    frame.width = 100
    frame.height = 80
    frame.gap = 0
    frame.padding = 0
    const laid = layoutFrame(frame, 100, 80, [{ ...box, id: 'mark' }])
    expect(laid.places[0]).toMatchObject({ x: 0, y: 0, width: 100, height: 10 })
    expect(laid.contentHeight).toBe(80)
  })

  it('centers a short stack and scrolls a tall one from the start', () => {
    const frame = createVerticalFrameComponent([])
    frame.gap = 0
    frame.padding = 0
    frame.alignMain = 'center'
    const fitted = layoutFrame(frame, 40, 100, [{ ...box, id: 'mark', width: 10, height: 10 }])
    expect(fitted.places[0]?.y).toBe(45)
    const overflowing = layoutFrame(frame, 40, 100, [{ ...box, id: 'mark', width: 10, height: 180 }])
    expect(overflowing.places[0]?.y).toBe(0)
    expect(overflowing.contentHeight).toBe(180)
  })

  it('wraps a vertical frame into columns', () => {
    const frame = createVerticalFrameComponent([])
    frame.count = 2
    frame.gap = 0
    frame.padding = 0
    frame.alignCross = 'start'
    const laid = layoutFrame(frame, 100, 40, [
      { id: 'a', width: 10, height: 8, row: 0, column: 0 },
      { id: 'b', width: 12, height: 8, row: 0, column: 0 },
      { id: 'c', width: 14, height: 8, row: 0, column: 0 }
    ])
    expect(laid.places.map((item) => [item.id, item.x, item.y])).toEqual([
      ['a', 0, 0],
      ['b', 50, 0],
      ['c', 0, 8]
    ])
  })

  it('keeps a hole and sizes an empty column like the widest', () => {
    const frame = createGridFrameComponent([])
    frame.gap = 0
    frame.padding = 0
    const laid = layoutFrame(frame, 80, 40, [
      { id: 'a', width: 10, height: 8, row: 1, column: 1 },
      { id: 'b', width: 30, height: 12, row: 1, column: 3 }
    ])
    expect(laid.places.find((item) => item.id === 'b')).toMatchObject({ x: 40, y: 0, width: 30, height: 12 })
  })

  it('stretches a fixed cell', () => {
    const frame = createGridFrameComponent([])
    frame.sizing = 'fixed'
    frame.cellWidth = 40
    frame.cellHeight = 24
    frame.gap = 0
    frame.padding = 0
    const laid = layoutFrame(frame, 80, 40, [{ id: 'a', width: 10, height: 8, row: 1, column: 2 }])
    expect(laid.places[0]).toMatchObject({ x: 40, y: 0, width: 40, height: 24 })
  })
})

describe('grid cells', () => {
  it('fills the earliest hole and the next row or column when the grid is full', () => {
    expect(nextCell([], 'row')).toEqual({ row: 1, column: 1 })
    const cells = [
      { id: 'a', row: 1, column: 1 },
      { id: 'b', row: 1, column: 3 }
    ]
    expect(nextCell(cells, 'row')).toEqual({ row: 1, column: 2 })
    expect(nextCell([{ id: 'a', row: 1, column: 1 }, { id: 'b', row: 1, column: 2 }], 'row')).toEqual({ row: 2, column: 1 })
    expect(nextCell([{ id: 'a', row: 1, column: 1 }, { id: 'b', row: 1, column: 2 }], 'column')).toEqual({ row: 1, column: 3 })
  })

  it('moves an occupant into the vacated cell and leaves other cells alone', () => {
    const cells = [
      { id: 'a', row: 1, column: 1 },
      { id: 'b', row: 1, column: 2 },
      { id: 'c', row: 2, column: 1 }
    ]
    expect(moveCell(cells, 'a', 1, 2, 'row')).toEqual([
      { id: 'a', row: 1, column: 2 },
      { id: 'b', row: 1, column: 1 },
      { id: 'c', row: 2, column: 1 }
    ])
    expect(moveCell(cells, 'a', 1, 1, 'row')).toEqual(cells)
    expect(moveCell(cells, 'c', 2, 2, 'column').find((cell) => cell.id === 'a')).toEqual({ id: 'a', row: 1, column: 1 })
    expect(moveCell([{ id: 'a', row: 1, column: 1 }, { id: 'b', row: 1, column: 2 }], 'b', 1, 1, 'row')).toEqual([
      { id: 'a', row: 1, column: 2 },
      { id: 'b', row: 1, column: 1 }
    ])
  })

  it('keeps an authored label able to store a cell', () => {
    const label = createLabelComponent([])
    label.row = 2
    label.column = 3
    expect(label.row).toBe(2)
    expect(label.column).toBe(3)
  })
})
