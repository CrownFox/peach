import { describe, expect, it } from 'vitest'
import { actualSize, clientToWorld, fitBounds, fitContent, gridPath, isMiddleDoubleClick, layoutPoint, panBy, worldToClient, zoomAt } from './canvasView'

describe('canvas view', () => {
  it('keeps the point under the cursor fixed while zooming', () => {
    const view = { panX: 40, panY: -20, zoom: 1 }
    const cursor = { x: 180, y: 90 }
    const before = clientToWorld(view, cursor.x, cursor.y)
    const next = zoomAt(view, cursor.x, cursor.y, 2)
    const after = clientToWorld(next, cursor.x, cursor.y)
    expect(next.zoom).toBe(2)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    const restored = zoomAt(next, cursor.x, cursor.y, 1)
    const restoredPoint = clientToWorld(restored, cursor.x, cursor.y)
    expect(restored.zoom).toBe(1)
    expect(restoredPoint.x).toBeCloseTo(before.x)
    expect(restoredPoint.y).toBeCloseTo(before.y)
  })

  it('stops at the zoom limits and pans by screen pixels', () => {
    expect(zoomAt({ panX: 0, panY: 0, zoom: 1 }, 10, 10, 100).zoom).toBe(16)
    expect(zoomAt({ panX: 0, panY: 0, zoom: 1 }, 10, 10, 0.01).zoom).toBe(0.1)
    expect(panBy({ panX: 1, panY: 2, zoom: 1 }, -5, 3)).toMatchObject({ panX: -4, panY: 5, zoom: 1 })
  })

  it('maps a pointer through an outer zoom back into layout pixels', () => {
    expect(layoutPoint(40, 20, 200, 100, 100, 50)).toEqual({ x: 20, y: 10 })
  })

  it('fits a box that is not at the origin and returns the center to 100%', () => {
    const bounds = { x: 40, y: 10, width: 200, height: 100 }
    const framed = fitBounds(400, 300, bounds)
    const fitted = fitContent(400, 300, bounds.width, bounds.height)
    expect(framed.zoom).toBe(fitted.zoom)
    expect(framed.panX).toBeCloseTo(fitted.panX - bounds.x * fitted.zoom)
    expect(framed.panY).toBeCloseTo(fitted.panY - bounds.y * fitted.zoom)
    const actual = actualSize({ panX: 12, panY: 8, zoom: 2 }, 200, 100)
    expect(actual.zoom).toBe(1)
    expect(clientToWorld(actual, 100, 50)).toEqual(clientToWorld({ panX: 12, panY: 8, zoom: 2 }, 100, 50))
  })

  it('treats a second middle press as a double-click when it lands with the first', () => {
    const first = { time: 1000, x: 40, y: 50 }
    expect(isMiddleDoubleClick(null, 1200, 40, 50)).toBe(false)
    expect(isMiddleDoubleClick(first, 1400, 44, 54)).toBe(true)
    expect(isMiddleDoubleClick(first, 1500, 40, 50)).toBe(true)
    expect(isMiddleDoubleClick(first, 1501, 40, 50)).toBe(false)
    expect(isMiddleDoubleClick(first, 1200, 49, 50)).toBe(false)
  })

  it('places a world rectangle on the stage for chrome drawn outside the zoom', () => {
    const view = { panX: 30, panY: -10, zoom: 4 }
    const box = worldToClient(view, { x: 8, y: 5, width: 16, height: 2 })
    expect(box).toEqual({ x: 62, y: 10, width: 64, height: 8 })
    expect(clientToWorld(view, box.x, box.y)).toEqual({ x: 8, y: 5 })
  })

  it('draws every grid line in stage pixels, closing an edge only on a whole cell', () => {
    const view = { panX: 10, panY: 20, zoom: 2 }
    expect(gridPath(view, { x: 0, y: 0, width: 32, height: 24 }, 16, 16)).toBe('M10 20v48M42 20v48M74 20v48M10 20h64M10 52h64')
    expect(gridPath(view, { x: 0, y: 0, width: 32, height: 24 }, 0, 16)).toBe('')
    expect(gridPath(view, { x: 0, y: 0, width: 0, height: 24 }, 16, 16)).toBe('')
  })
})
