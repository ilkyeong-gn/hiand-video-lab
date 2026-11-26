import { describe, expect, it } from 'vitest'
import { conditionHref, P0_EXPERIMENTS, runIdFor } from './experiments.ts'
import { parseLabParams } from './params.ts'

const query = (href: string) => new URL(href, 'http://x/').searchParams

describe('P0 실행 순서표', () => {
  it('docs/demo-design.md 5절 P0 실험을 모두 둔다', () => {
    expect(P0_EXPERIMENTS.map((experiment) => experiment.id)).toEqual(['E1', 'E2a', 'E2b', 'E3', 'E4', 'E5', 'E7'])
  })

  it('모든 링크가 /lab.html을 가리키고, 쓴 값이 그대로 읽힌다', () => {
    for (const experiment of P0_EXPERIMENTS) {
      expect(experiment.conditions.length).toBeGreaterThan(0)
      for (const condition of experiment.conditions) {
        const href = conditionHref(experiment, condition, 'sim-ios27-r1')
        expect(href.startsWith('./lab.html?engine=')).toBe(true)
        const { cap, ...params } = condition.params
        expect(parseLabParams(query(href))).toMatchObject({ ...params, run: `${experiment.id}-sim-ios27-r1` })
        expect(query(href).get('cap')).toBe(cap ? '1' : null)
      }
    }
  })

  it('조건이 실험의 정의와 맞다', () => {
    const byId = Object.fromEntries(P0_EXPERIMENTS.map((experiment) => [experiment.id, experiment]))
    const engines = (id: string) => new Set(byId[id]!.conditions.map((condition) => condition.params.engine))
    expect(engines('E1')).toEqual(new Set(['native']))
    expect(engines('E2a')).toEqual(new Set(['hlsjs-mms']))
    expect(engines('E2b')).toEqual(new Set(['swap']))
    expect(engines('E3')).toEqual(new Set(['hlsjs']))
    expect(new Set(byId.E4!.conditions.map((condition) => condition.params.subs))).toEqual(new Set(['native', 'custom', 'hls']))
    expect(new Set(byId.E5!.conditions.map((condition) => condition.params.ladder))).toEqual(new Set(['2', '4']))
    // E7은 저장값을 보므로 링크에 lang을 넣지 않는다
    for (const condition of byId.E7!.conditions) {
      expect(query(conditionHref(byId.E7!, condition, '')).has('lang')).toBe(false)
    }
  })

  it('runIdFor: 꼬리표가 없으면 dev', () => {
    expect(runIdFor('E2a', ' sim ios27 r1 ')).toBe('E2a-sim-ios27-r1')
    expect(runIdFor('E2a', '')).toBe('E2a-dev')
  })
})
