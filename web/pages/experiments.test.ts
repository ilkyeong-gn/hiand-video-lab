import { describe, expect, it } from 'vitest'
import { conditionHref, conditionKey, type Experiment, P0_EXPERIMENTS, runIdFor } from './experiments.ts'
import { parseLabParams } from './params.ts'

const query = (href: string) => new URL(href, 'http://x/').searchParams
const byId = Object.fromEntries(P0_EXPERIMENTS.map((experiment) => [experiment.id, experiment])) as Record<
  string,
  Experiment
>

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
        expect(parseLabParams(query(href))).toMatchObject({
          ...condition.params,
          quality: experiment.quality,
          run: runIdFor(experiment, condition, 'sim-ios27-r1'),
        })
      }
    }
  })

  it('run은 조건마다 다르다(실험 사이에서도 겹치지 않는다)', () => {
    const runs = P0_EXPERIMENTS.flatMap((experiment) =>
      experiment.conditions.map((condition) => runIdFor(experiment, condition, 'sim27-r1')),
    )
    expect(new Set(runs).size).toBe(runs.length)
  })

  it('조건 키는 그 실험에서 바뀌는 engine·ladder·profile·subs·cap만 짧게 쓴다', () => {
    const keys = (id: string) => byId[id]!.conditions.map((condition) => conditionKey(byId[id]!, condition))
    expect(keys('E1')).toEqual(['stepdown', 'outage'])
    expect(keys('E2a')).toEqual(['steady10m', 'stepdown'])
    expect(keys('E2b')).toEqual(['subscustom', 'subsnative'])
    expect(keys('E3')).toEqual(['steady10m', 'stepdown', 'steady10m-cap'])
    expect(keys('E4')).toContain('hlsjs-subsnative')
    expect(keys('E5')).toContain('hlsjs-ladder2-stepdown')
    expect(keys('E7')).toEqual(['hlsjs-ladder4', 'hlsjs-ladder2', 'swap-ladder4', 'swap-ladder2'])
    // 계약의 예: E5-hlsjs-ladder2-stepdown-sim27-r1
    const e5 = byId.E5!
    const condition = e5.conditions.find((item) => conditionKey(e5, item) === 'hlsjs-ladder2-stepdown')!
    expect(runIdFor(e5, condition, 'sim27-r1')).toBe('E5-hlsjs-ladder2-stepdown-sim27-r1')
  })

  it('quality: E7만 saved, 나머지 링크는 auto를 명시한다', () => {
    for (const experiment of P0_EXPERIMENTS) {
      for (const condition of experiment.conditions) {
        expect(query(conditionHref(experiment, condition, '')).get('quality')).toBe(
          experiment.id === 'E7' ? 'saved' : 'auto',
        )
      }
    }
  })

  it('조건이 실험의 정의와 맞다', () => {
    const engines = (id: string) => new Set(byId[id]!.conditions.map((condition) => condition.params.engine))
    expect(engines('E1')).toEqual(new Set(['native']))
    expect(engines('E2a')).toEqual(new Set(['hlsjs-mms']))
    expect(engines('E2b')).toEqual(new Set(['swap']))
    expect(engines('E3')).toEqual(new Set(['hlsjs']))
    expect(new Set(byId.E4!.conditions.map((condition) => condition.params.subs))).toEqual(new Set(['native', 'custom', 'hls', 'frame']))
    expect(new Set(byId.E5!.conditions.map((condition) => condition.params.ladder))).toEqual(new Set(['2', '4']))
    expect(query(conditionHref(byId.E3!, byId.E3!.conditions[2]!, '')).get('cap')).toBe('1')
    // E7은 저장값을 보므로 링크에 lang을 넣지 않는다
    for (const condition of byId.E7!.conditions) {
      expect(query(conditionHref(byId.E7!, condition, '')).has('lang')).toBe(false)
    }
  })

  it('꼬리표가 없으면 dev, 공백은 -로', () => {
    const e1 = byId.E1!
    expect(runIdFor(e1, e1.conditions[0]!, ' sim ios27 r1 ')).toBe('E1-stepdown-sim-ios27-r1')
    expect(runIdFor(e1, e1.conditions[1]!, '')).toBe('E1-outage-dev')
  })
})
