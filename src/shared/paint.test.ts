import { describe, expect, it } from 'vitest'
import { pageScrollAnchor } from './paint'

describe('page scroll', () => {
  it('opens a page at the top', () => {
    expect(pageScrollAnchor({ pageKey: '', scrollTop: 0, scrollHeight: 0, clientHeight: 0 }, 'book\nChapter/Page', true)).toEqual({
      scrollTop: 0,
      follow: false
    })
    expect(pageScrollAnchor({ pageKey: 'book\nOne', scrollTop: 400, scrollHeight: 500, clientHeight: 80 }, 'book\nTwo', true)).toEqual({
      scrollTop: 0,
      follow: false
    })
  })

  it('stays on the chosen edge and leaves a reader who has moved away', () => {
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 0, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true, 'start')).toEqual({
      scrollTop: 0,
      follow: false
    })
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 320, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true, 'start')).toEqual({
      scrollTop: 320,
      follow: false
    })
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 320, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true, 'end')).toEqual({
      scrollTop: 320,
      follow: true
    })
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 40, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', true, 'end')).toEqual({
      scrollTop: 40,
      follow: false
    })
    expect(pageScrollAnchor({ pageKey: '', scrollTop: 0, scrollHeight: 0, clientHeight: 0 }, 'block', true, 'end')).toEqual({
      scrollTop: 0,
      follow: true
    })
  })

  it('returns to the top when scrolling is off', () => {
    expect(pageScrollAnchor({ pageKey: 'book\nChapter/Page', scrollTop: 320, scrollHeight: 400, clientHeight: 80 }, 'book\nChapter/Page', false)).toEqual({
      scrollTop: 0,
      follow: false
    })
  })
})
