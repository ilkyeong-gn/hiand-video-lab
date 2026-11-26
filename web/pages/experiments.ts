// L2 player 소유. 실행 순서표에 둘 P0 실험(docs/demo-design.md 5절)과 조건별 링크.
// run은 조건마다 다르다: <실험ID>-<조건 키>-<꼬리표>. 예: E5-hlsjs-ladder2-stepdown-sim27-r1
import type { EngineKind, LabParams, SubsKind } from '../shared/contract.ts'
import { DEFAULT_PARAMS, labHref, type QualityParam } from './params.ts'

export interface ExperimentCondition {
  label: string
  params: Partial<LabParams>
  /** 기본값과 같아도 링크에 남길 키(E4의 lang 등) */
  keep?: (keyof LabParams)[]
}

export interface Experiment {
  id: string
  title: string
  target: string
  metric: string
  pass: string
  /** 링크의 quality. E7만 saved(저장값 확인), 나머지는 auto로 시작해 저장값이 섞이지 않게 한다 */
  quality: QualityParam
  conditions: ExperimentCondition[]
}

const SUBS: Exclude<SubsKind, 'none'>[] = ['native', 'custom', 'hls', 'frame'] // frame: P3 추가(감독자)
const E4_ENGINES: { engine: EngineKind; label: string }[] = [
  { engine: 'hlsjs', label: 'Android' },
  { engine: 'native', label: 'iOS 자동' },
  { engine: 'swap', label: 'iOS 교체' },
]

export const P0_EXPERIMENTS: Experiment[] = [
  {
    id: 'E1',
    title: 'iOS 자동 화질',
    target: 'iOS',
    metric: '화질 변화 시점, 끊김 횟수·시간',
    pass: '대역폭이 내려가면 끊기기 전에 화질이 내려가고, 회복 뒤 다시 올라간다',
    quality: 'auto',
    conditions: [
      { label: 'native · ladder-4 · step-down', params: { engine: 'native', ladder: '4', profile: 'step-down' } },
      { label: 'native · ladder-4 · outage', params: { engine: 'native', ladder: '4', profile: 'outage' } },
    ],
  },
  {
    id: 'E2a',
    title: 'iOS 수동 고정 (MMS)',
    target: 'iOS 17.1+',
    metric: '고정 유지, 바꾸는 데 걸린 시간, 검은 화면',
    pass: '고정이 유지되고, 바꾸기가 1초 안에 검은 화면 없이 된다',
    quality: 'auto',
    conditions: [
      { label: 'hlsjs-mms · steady-10m', params: { engine: 'hlsjs-mms', profile: 'steady-10m' } },
      { label: 'hlsjs-mms · step-down', params: { engine: 'hlsjs-mms', profile: 'step-down' } },
    ],
  },
  {
    id: 'E2b',
    title: 'iOS 수동 고정 (교체)',
    target: 'iOS 전 버전',
    metric: '끊기는 시간, 위치 오차, 자막 유지',
    pass: '끊김 2초 이하, 위치 오차 0.5초 이하, 자막이 이어진다',
    quality: 'auto',
    conditions: [
      { label: 'swap · steady-10m · custom 자막', params: { engine: 'swap', profile: 'steady-10m', subs: 'custom' }, keep: ['subs'] },
      { label: 'swap · steady-10m · native 자막', params: { engine: 'swap', profile: 'steady-10m', subs: 'native' } },
    ],
  },
  {
    id: 'E3',
    title: 'Android 자동·수동',
    target: 'Android',
    metric: '바꾸는 데 걸린 시간, 끊김 (smooth=nextLevel ↔ immediate=currentLevel)',
    pass: 'nextLevel이 끊김 없이 다음 세그먼트에 반영된다',
    quality: 'auto',
    conditions: [
      { label: 'hlsjs · steady-10m', params: { engine: 'hlsjs', profile: 'steady-10m' } },
      { label: 'hlsjs · step-down', params: { engine: 'hlsjs', profile: 'step-down' } },
      { label: 'hlsjs · steady-10m · cap=1', params: { engine: 'hlsjs', profile: 'steady-10m', cap: true } },
    ],
  },
  {
    id: 'E4',
    title: '자막 싱크',
    target: 'iOS·Android',
    metric: '큐 표시 시각 − 예정 시각 (화질 변경 전후)',
    pass: '±200ms 안',
    quality: 'auto',
    conditions: E4_ENGINES.flatMap(({ engine, label }) =>
      SUBS.map((subs) => ({
        label: `${label} · ${engine} · subs=${subs}`,
        params: { engine, subs, lang: 'KO' as const, profile: 'steady-10m' as const },
        keep: ['subs', 'lang'] as (keyof LabParams)[],
      })),
    ),
  },
  {
    id: 'E5',
    title: '사다리 두 단계 vs 네 단계',
    target: 'iOS·Android',
    metric: '끊김 비율, 화질 변경 횟수',
    pass: '차이가 크면 BE 사다리에 낮은 단계를 넣자고 제안한다',
    quality: 'auto',
    conditions: (['native', 'hlsjs'] as const).flatMap((engine) =>
      (['step-down', 'lte-trace'] as const).flatMap((profile) =>
        (['2', '4'] as const).map((ladder) => ({
          label: `${engine} · ladder-${ladder} · ${profile}`,
          params: { engine, ladder, profile },
          keep: ['ladder'] as (keyof LabParams)[],
        })),
      ),
    ),
  },
  {
    id: 'E7',
    title: '선택값 저장',
    target: 'iOS·Android',
    metric: '다른 영상, 앱 재시작, 웹뷰 다시 만들기 뒤 저장값 유지',
    pass: '세 경우 모두 유지된다 (링크에 lang을 넣지 않는다)',
    quality: 'saved',
    conditions: (['hlsjs', 'swap'] as const).flatMap((engine) =>
      (['4', '2'] as const).map((ladder) => ({
        label: `${engine} · ladder-${ladder}${ladder === '2' ? ' (다른 영상)' : ''}`,
        params: { engine, ladder },
        keep: ['ladder'] as (keyof LabParams)[],
      })),
    ),
  },
]

const KEY_ORDER = ['engine', 'ladder', 'profile', 'subs', 'cap'] as const
type ConditionKeyName = (typeof KEY_ORDER)[number]

const effective = (condition: ExperimentCondition): LabParams => ({ ...DEFAULT_PARAMS, ...condition.params })

function keyToken(name: ConditionKeyName, params: LabParams): string {
  const compact = (value: string) => value.replace(/-/g, '')
  switch (name) {
    case 'engine':
      return compact(params.engine) // hlsjs-mms → hlsjsmms
    case 'ladder':
      return `ladder${params.ladder}`
    case 'profile':
      return compact(params.profile) // step-down → stepdown
    case 'subs':
      return `subs${params.subs}`
    case 'cap':
      return params.cap ? 'cap' : ''
  }
}

/** 조건 키: engine·ladder·profile·subs·cap 중 그 실험 안에서 바뀌는 값만 짧게. 예: hlsjs-ladder2-stepdown */
export function conditionKey(experiment: Experiment, condition: ExperimentCondition): string {
  const varying = KEY_ORDER.filter(
    (name) => new Set(experiment.conditions.map((item) => String(effective(item)[name]))).size > 1,
  )
  const params = effective(condition)
  return varying
    .map((name) => keyToken(name, params))
    .filter(Boolean)
    .join('-')
}

/** <실험ID>-<조건 키>-<꼬리표>. 꼬리표가 없으면 dev */
export function runIdFor(experiment: Experiment, condition: ExperimentCondition, tail: string): string {
  const cleaned = tail.trim().replace(/\s+/g, '-') || 'dev'
  return [experiment.id, conditionKey(experiment, condition), cleaned].filter(Boolean).join('-')
}

export function conditionHref(experiment: Experiment, condition: ExperimentCondition, tail: string): string {
  return labHref(
    { ...condition.params, quality: experiment.quality, run: runIdFor(experiment, condition, tail) },
    [...(condition.keep ?? []), 'quality'],
  )
}
