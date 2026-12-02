import type { FrameAlignCross, FrameAlignMain, FrameComponent, GridFlow, GridFrameComponent, MenuComponent } from './types'

export type LayoutItem = {
  id: string
  width: number
  height: number
  row: number
  column: number
}

export type PlacedItem = {
  id: string
  x: number
  y: number
  width: number
  height: number
  row: number
  column: number
}

export type LayoutResult = {
  places: PlacedItem[]
  contentWidth: number
  contentHeight: number
}

export type GridCell = { id: string; row: number; column: number }

export type Box = { x: number; y: number; width: number; height: number }

export function isFrame(component: { type: string }): component is FrameComponent {
  return component.type === 'verticalFrame' || component.type === 'horizontalFrame' || component.type === 'gridFrame'
}

export function isGrid(component: { type: string }): component is GridFrameComponent {
  return component.type === 'gridFrame'
}

export function frameLocksAxis(
  frame: FrameComponent,
  axis: 'x' | 'y' | 'width' | 'height',
  alignCross: FrameAlignCross = frame.alignCross
): boolean {
  if (axis === 'x' || axis === 'y') return true
  if (frame.type === 'gridFrame') return frame.sizing === 'fixed'
  if (frame.type === 'verticalFrame') return axis === 'width' && alignCross === 'stretch'
  return axis === 'height' && alignCross === 'stretch'
}

export function layoutFrame(frame: FrameComponent, width: number, height: number, items: readonly LayoutItem[]): LayoutResult {
  const box = {
    width: Math.max(0, width),
    height: Math.max(0, height),
    gap: Math.max(0, frame.gap),
    padding: Math.max(0, frame.padding),
    alignMain: frame.alignMain,
    alignCross: frame.alignCross
  }
  if (frame.type === 'gridFrame') return layoutGrid(frame, box, items)
  return layoutStack(frame.type === 'verticalFrame' ? 'vertical' : 'horizontal', { ...box, count: frame.count }, items)
}

export function nextCell(cells: readonly GridCell[], flow: GridFlow): { row: number; column: number } {
  return earliestEmpty(cells.filter((cell) => cell.row >= 1 && cell.column >= 1), flow)
}

export function moveCell(cells: readonly GridCell[], id: string, row: number, column: number, flow: GridFlow): GridCell[] {
  const copy = cells.map((cell) => ({ ...cell }))
  const current = copy.find((cell) => cell.id === id)
  if (!current || (current.row === row && current.column === column)) return copy
  const occupant = copy.find((cell) => cell.id !== id && cell.row === row && cell.column === column)
  if (!occupant) {
    current.row = row
    current.column = column
    return copy
  }
  const span = {
    rows: Math.max(0, ...copy.map((cell) => (cell.row >= 1 ? cell.row : 0))),
    columns: Math.max(0, ...copy.map((cell) => (cell.column >= 1 ? cell.column : 0)))
  }
  const vacated = copy.filter((cell) => cell.id !== id && cell.row >= 1 && cell.column >= 1)
  const open = earliestEmpty(vacated, flow, span)
  occupant.row = open.row
  occupant.column = open.column
  current.row = row
  current.column = column
  return copy
}

export function clipBox(box: Box, frame: Box): Box | null {
  const x = Math.max(box.x, frame.x)
  const y = Math.max(box.y, frame.y)
  const right = Math.min(box.x + box.width, frame.x + frame.width)
  const bottom = Math.min(box.y + box.height, frame.y + frame.height)
  if (right <= x || bottom <= y) return null
  return { x, y, width: right - x, height: bottom - y }
}

export function childCell(component: MenuComponent, override: { row?: number; column?: number } | undefined): { row: number; column: number } {
  const row = typeof override?.row === 'number' ? override.row : component.row
  const column = typeof override?.column === 'number' ? override.column : component.column
  return {
    row: typeof row === 'number' && row >= 1 ? Math.floor(row) : 0,
    column: typeof column === 'number' && column >= 1 ? Math.floor(column) : 0
  }
}

function layoutStack(
  direction: 'vertical' | 'horizontal',
  box: { width: number; height: number; gap: number; padding: number; alignMain: FrameAlignMain; alignCross: FrameAlignCross; count: number },
  items: readonly LayoutItem[]
): LayoutResult {
  const vertical = direction === 'vertical'
  const tracks = Math.max(1, Math.round(box.count) || 1)
  const innerCross = Math.max(0, (vertical ? box.width : box.height) - box.padding * 2)
  const mainLimit = Math.max(0, (vertical ? box.height : box.width) - box.padding * 2)
  const track = tracks > 1 ? Math.max(0, (innerCross - box.gap * (tracks - 1)) / tracks) : innerCross
  const rows: LayoutItem[][] = []
  items.forEach((item, index) => {
    const row = Math.floor(index / tracks)
    const line = rows[row] ?? []
    line.push(item)
    rows[row] = line
  })
  const rowMain = rows.map((row) => Math.max(0, ...row.map((item) => Math.max(0, vertical ? item.height : item.width))))
  const contentMain = rowMain.reduce((sum, size) => sum + size, 0) + Math.max(0, rows.length - 1) * box.gap
  const fits = contentMain <= mainLimit + 0.001
  let offset = box.padding
  let between = 0
  if (fits && rows.length > 0) {
    const extra = mainLimit - contentMain
    if (box.alignMain === 'center') offset += extra / 2
    else if (box.alignMain === 'end') offset += extra
    else if (box.alignMain === 'space-between' && rows.length > 1) between = extra / (rows.length - 1)
  }
  const places: PlacedItem[] = []
  rows.forEach((row, rowIndex) => {
    row.forEach((item, column) => {
      const crossOrigin = box.padding + column * (track + box.gap)
      const childCross = Math.max(0, vertical ? item.width : item.height)
      const childMain = Math.max(0, vertical ? item.height : item.width)
      let crossPos = crossOrigin
      let crossLen = childCross
      if (box.alignCross === 'stretch') crossLen = track
      else if (box.alignCross === 'center') crossPos += (track - childCross) / 2
      else if (box.alignCross === 'end') crossPos += track - childCross
      const mainPos = offset
      places.push({
        id: item.id,
        x: vertical ? crossPos : mainPos,
        y: vertical ? mainPos : crossPos,
        width: vertical ? crossLen : childMain,
        height: vertical ? childMain : crossLen,
        row: rowIndex + 1,
        column: column + 1
      })
    })
    offset += (rowMain[rowIndex] ?? 0) + box.gap + between
  })
  const contentMainSize = fits ? (vertical ? box.height : box.width) : box.padding + contentMain + box.padding
  return {
    places,
    contentWidth: vertical ? box.width : contentMainSize,
    contentHeight: vertical ? contentMainSize : box.height
  }
}

function layoutGrid(
  frame: GridFrameComponent,
  box: { width: number; height: number; gap: number; padding: number; alignMain: FrameAlignMain; alignCross: FrameAlignCross },
  items: readonly LayoutItem[]
): LayoutResult {
  const placed = items.map((item) => ({
    ...item,
    row: item.row >= 1 ? item.row : 1,
    column: item.column >= 1 ? item.column : 1,
    width: Math.max(0, item.width),
    height: Math.max(0, item.height)
  }))
  if (placed.length === 0) return { places: [], contentWidth: box.width, contentHeight: box.height }
  const maxRow = Math.max(...placed.map((item) => item.row))
  const maxColumn = Math.max(...placed.map((item) => item.column))
  const columnWidth = Array.from({ length: maxColumn + 1 }, () => 0)
  const rowHeight = Array.from({ length: maxRow + 1 }, () => 0)
  if (frame.sizing === 'fixed') {
    const cellWidth = Math.max(1, frame.cellWidth)
    const cellHeight = Math.max(1, frame.cellHeight)
    for (let column = 1; column <= maxColumn; column += 1) columnWidth[column] = cellWidth
    for (let row = 1; row <= maxRow; row += 1) rowHeight[row] = cellHeight
  } else {
    for (const item of placed) {
      columnWidth[item.column] = Math.max(columnWidth[item.column] ?? 0, item.width)
      rowHeight[item.row] = Math.max(rowHeight[item.row] ?? 0, item.height)
    }
    const widest = Math.max(...columnWidth.slice(1))
    const tallest = Math.max(...rowHeight.slice(1))
    for (let column = 1; column <= maxColumn; column += 1) if ((columnWidth[column] ?? 0) === 0) columnWidth[column] = widest
    for (let row = 1; row <= maxRow; row += 1) if ((rowHeight[row] ?? 0) === 0) rowHeight[row] = tallest
  }
  const places = placed.map((item) => {
    let x = box.padding
    for (let column = 1; column < item.column; column += 1) x += (columnWidth[column] ?? 0) + box.gap
    let y = box.padding
    for (let row = 1; row < item.row; row += 1) y += (rowHeight[row] ?? 0) + box.gap
    if (frame.sizing === 'fixed') {
      return { id: item.id, x, y, width: columnWidth[item.column] ?? 0, height: rowHeight[item.row] ?? 0, row: item.row, column: item.column }
    }
    const cellWidth = columnWidth[item.column] ?? item.width
    const cellHeight = rowHeight[item.row] ?? item.height
    let left = x
    let top = y
    if (box.alignCross === 'center') left += (cellWidth - item.width) / 2
    else if (box.alignCross === 'end') left += cellWidth - item.width
    if (box.alignMain === 'center') top += (cellHeight - item.height) / 2
    else if (box.alignMain === 'end') top += cellHeight - item.height
    return { id: item.id, x: left, y: top, width: item.width, height: item.height, row: item.row, column: item.column }
  })
  const contentWidth = box.padding * 2 + columnWidth.slice(1).reduce((sum, size) => sum + size, 0) + box.gap * Math.max(0, maxColumn - 1)
  const contentHeight = box.padding * 2 + rowHeight.slice(1).reduce((sum, size) => sum + size, 0) + box.gap * Math.max(0, maxRow - 1)
  return {
    places,
    contentWidth: Math.max(box.width, contentWidth),
    contentHeight: Math.max(box.height, contentHeight)
  }
}

function earliestEmpty(
  cells: readonly GridCell[],
  flow: GridFlow,
  span?: { rows: number; columns: number }
): { row: number; column: number } {
  const occupied = new Set(cells.map((cell) => `${cell.row},${cell.column}`))
  if (occupied.size === 0 && !span) return { row: 1, column: 1 }
  const maxRow = Math.max(span?.rows ?? 0, ...(cells.length > 0 ? cells.map((cell) => cell.row) : [0]))
  const maxColumn = Math.max(span?.columns ?? 0, ...(cells.length > 0 ? cells.map((cell) => cell.column) : [0]))
  if (flow === 'column') {
    for (let column = 1; column <= maxColumn; column += 1) {
      for (let row = 1; row <= maxRow; row += 1) {
        if (!occupied.has(`${row},${column}`)) return { row, column }
      }
    }
    return { row: 1, column: maxColumn + 1 }
  }
  for (let row = 1; row <= maxRow; row += 1) {
    for (let column = 1; column <= maxColumn; column += 1) {
      if (!occupied.has(`${row},${column}`)) return { row, column }
    }
  }
  return { row: maxRow + 1, column: 1 }
}
