import { describe, expect, it } from 'vitest'
import { CUSTOM_CUE_CLASS, renderCues, stripCueTags } from './custom'
import { findSubtitleTrackIndex } from './hls'
import { createRenderer } from './index'

const cue = (id: string, startTime: number, text: string) =>
  ({ id, startTime, endTime: startTime + 1.8, text }) as unknown as TextTrackCue

describe('custom renderCues', () => {
  it('보이는 큐마다 한 줄씩, 큐 ID를 달고, VTT 줄바꿈을 살린다', () => {
    const box = document.createElement('div')
    renderCues(box, [cue('c02', 2, '[02.0] 첫 줄\n둘째 줄'), cue('', 3, '[03.0] <v 민지>겹친 큐</v>')], 'KO')
    const spans = box.querySelectorAll<HTMLElement>(`.${CUSTOM_CUE_CLASS}`)
    expect(spans).toHaveLength(2)
    expect(spans[0]!.dataset.cueId).toBe('c02')
    expect(spans[0]!.textContent).toBe('[02.0] 첫 줄\n둘째 줄')
    expect(spans[0]!.style.whiteSpace).toBe('pre-line')
    expect(spans[1]!.dataset.cueId).toBe('c03')
    expect(spans[1]!.textContent).toBe('[03.0] 겹친 큐')
    expect(box.lang).toBe('ko')
    expect(box.style.wordBreak).toBe('keep-all')
  })

  it('중국어·일본어는 글자 사이에서 접고, 큐가 없으면 비운다', () => {
    const box = document.createElement('div')
    renderCues(box, [cue('c04', 4, '[04.0] 很长的中文句子')], 'ZH_HANS')
    expect(box.lang).toBe('zh-Hans')
    expect(box.style.wordBreak).toBe('normal')
    renderCues(box, [], null)
    expect(box.childElementCount).toBe(0)
  })

  it('stripCueTags', () => {
    expect(stripCueTags('<c.yellow>노랑</c> <i>기울임</i> &amp; <00:00:01.000>시간')).toBe('노랑 기울임 & 시간')
  })
})

describe('hls findSubtitleTrackIndex', () => {
  const tracks = [
    { id: 0, lang: 'ko', name: '한국어' },
    { id: 1, lang: 'en', name: 'English' },
    { id: 2, lang: 'zh-Hans', name: '简体中文' },
    { id: 3, name: 'zh-hant', attrs: { LANGUAGE: 'zh-Hant' } },
  ]
  it('LANGUAGE·NAME에서 언어를 찾는다', () => {
    expect(findSubtitleTrackIndex(tracks, 'EN')).toBe(1)
    expect(findSubtitleTrackIndex(tracks, 'ZH_HANS')).toBe(2)
    expect(findSubtitleTrackIndex(tracks, 'ZH_HANT')).toBe(3)
  })
  it('없거나 끄면 -1', () => {
    expect(findSubtitleTrackIndex(tracks, 'JA')).toBe(-1)
    expect(findSubtitleTrackIndex(tracks, null)).toBe(-1)
  })
})

describe('createRenderer', () => {
  it('방식마다 렌더러, none이면 null', () => {
    expect(createRenderer('native')?.kind).toBe('native')
    expect(createRenderer('custom')?.kind).toBe('custom')
    expect(createRenderer('hls')?.kind).toBe('hls')
    expect(createRenderer('none')).toBeNull()
  })
})
