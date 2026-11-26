import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS, hasExplicitLanguage, labHref, parseLabParams, playbackSourceFor } from './params.ts'

describe('parseLabParams', () => {
  it('빠진 값은 계약의 기본값', () => {
    expect(parseLabParams('')).toEqual({
      engine: 'native',
      src: 'pattern',
      ladder: '4',
      segments: 'fmp4',
      subs: 'custom',
      lang: 'KO',
      profile: 'none',
      content: 'demo',
      run: 'dev',
    })
  })

  it('쿼리 값을 읽는다', () => {
    expect(
      parseLabParams('?engine=hlsjs&src=tos&ladder=2&segments=ts&subs=hls&lang=EN&profile=step-down&content=demo-2&run=E3-pixel-r1'),
    ).toEqual({
      engine: 'hlsjs',
      src: 'tos',
      ladder: '2',
      segments: 'ts',
      subs: 'hls',
      lang: 'EN',
      profile: 'step-down',
      content: 'demo-2',
      run: 'E3-pixel-r1',
    })
  })

  it('모르는 값은 기본값으로, lang=off는 null, 파일 이름 꼴(zh-hans)도 받는다', () => {
    const params = parseLabParams('?engine=vlc&ladder=3&subs=fancy&profile=fast&content=../x&run=%20%20')
    expect(params).toEqual(DEFAULT_PARAMS)
    expect(parseLabParams('?lang=off').lang).toBeNull()
    expect(parseLabParams('?lang=zh-hans').lang).toBe('ZH_HANS')
    expect(parseLabParams('?lang=xx').lang).toBe('KO')
  })

  it('hasExplicitLanguage: 쿼리에 올바른 lang이 있을 때만', () => {
    expect(hasExplicitLanguage('?lang=EN')).toBe(true)
    expect(hasExplicitLanguage('?lang=off')).toBe(true)
    expect(hasExplicitLanguage('?lang=xx')).toBe(false)
    expect(hasExplicitLanguage('?engine=hlsjs')).toBe(false)
  })
})

describe('playbackSourceFor', () => {
  it('ladder-4: master와 화질별 단일 마스터 4개 (CONTRACT.md 3절)', () => {
    expect(playbackSourceFor(parseLabParams('?engine=swap'))).toEqual({
      master: '/media/pattern/ladder-4/fmp4/master.m3u8',
      variants: {
        1080: '/media/pattern/ladder-4/fmp4/master-1080p.m3u8',
        720: '/media/pattern/ladder-4/fmp4/master-720p.m3u8',
        480: '/media/pattern/ladder-4/fmp4/master-480p.m3u8',
        360: '/media/pattern/ladder-4/fmp4/master-360p.m3u8',
      },
    })
  })

  it('ladder-2는 1080·720만, subs=hls는 master-subs, profile은 쿼리로', () => {
    const source = playbackSourceFor(parseLabParams('?src=tos&ladder=2&segments=ts&subs=hls&profile=outage'))
    expect(source.master).toBe('/media/tos/ladder-2/ts/master-subs.m3u8?profile=outage')
    expect(source.variants).toEqual({
      1080: '/media/tos/ladder-2/ts/master-1080p.m3u8?profile=outage',
      720: '/media/tos/ladder-2/ts/master-720p.m3u8?profile=outage',
    })
  })
})

describe('labHref', () => {
  it('engine은 늘 적고, 기본값은 빼고, keep은 남긴다', () => {
    expect(labHref({ engine: 'native', ladder: '4', profile: 'step-down', run: 'E1-x' })).toBe(
      './lab.html?engine=native&profile=step-down&run=E1-x',
    )
    expect(labHref({ engine: 'hlsjs', lang: 'KO', subs: 'custom' }, ['lang', 'subs'])).toBe(
      './lab.html?engine=hlsjs&subs=custom&lang=KO',
    )
    expect(labHref({ engine: 'hlsjs', lang: null, cap: true })).toBe('./lab.html?engine=hlsjs&lang=off&cap=1')
  })

  it('만든 링크를 다시 읽으면 같은 값', () => {
    const href = labHref({ engine: 'swap', ladder: '2', subs: 'hls', lang: 'JA', profile: 'lte-trace', run: 'E5-a' })
    expect(parseLabParams(new URL(href, 'http://x/').search)).toMatchObject({
      engine: 'swap',
      ladder: '2',
      subs: 'hls',
      lang: 'JA',
      profile: 'lte-trace',
      run: 'E5-a',
    })
  })
})
