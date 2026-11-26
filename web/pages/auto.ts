// 감독자 소유(P3, 2026-11-26). /auto.html이 차례로 돌릴 조건 목록 만들기(순수 함수).
// E7(선택값 저장)은 앱 재시작·웹뷰 다시 만들기가 필요해 자동 진행에서 뺀다.
import type { EngineKind } from '../shared/contract.ts'
import { conditionHref, P0_EXPERIMENTS } from './experiments.ts'
import { DEFAULT_PARAMS, ENGINES } from './params.ts'

/** 실험별 화질 바꾸기 일정(첫 playing 뒤 초). 자동 화질 실험(E1·E5)은 없음 */
export const AUTO_ACTIONS: Readonly<Record<string, string>> = {
  E2a: '15:720,35:1080,55:360,75:auto',
  E2b: '15:720,35:1080,55:360,75:auto',
  E3: '15:720,30:1080:i,45:480,60:720:i,75:auto',
  E4: '30:720,60:auto',
}

export interface AutoOptions {
  suite: string[] // 실행 순서대로
  engines: EngineKind[]
  reps: number
  dur: number
  tag: string
  /** 자막 방식으로 거르기(빈 배열이면 거르지 않음). 예: frame,custom */
  subs?: string[]
}

export interface AutoStep {
  label: string
  href: string // next 없는 /lab.html 주소
}

export function parseAutoOptions(query: URLSearchParams): AutoOptions & { i: number; wait: number } {
  const list = (key: string, fallback: string) =>
    (query.get(key) ?? fallback)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  const num = (key: string, fallback: number, min: number) => {
    const value = Number(query.get(key))
    return query.get(key) !== null && Number.isFinite(value) && value >= min ? value : fallback
  }
  return {
    suite: list('suite', 'E2a,E2b,E4,E1,E3,E5'),
    engines: list('engines', ENGINES.join(',')).filter((e): e is EngineKind => (ENGINES as readonly string[]).includes(e)),
    reps: Math.floor(num('reps', 3, 1)),
    dur: num('dur', 90, 1),
    tag: (query.get('tag') ?? 'auto').trim() || 'auto',
    subs: list('subs', ''),
    i: Math.floor(num('i', 0, 0)),
    wait: num('wait', 3, 0),
  }
}

export function buildSteps(opts: AutoOptions): AutoStep[] {
  const steps: AutoStep[] = []
  for (const id of opts.suite) {
    const experiment = P0_EXPERIMENTS.find((e) => e.id === id)
    if (!experiment || experiment.id === 'E7') continue
    for (const condition of experiment.conditions) {
      const engine = condition.params.engine ?? DEFAULT_PARAMS.engine
      if (!opts.engines.includes(engine)) continue
      const subs = condition.params.subs ?? DEFAULT_PARAMS.subs
      if (opts.subs?.length && !opts.subs.includes(subs)) continue
      for (let r = 1; r <= opts.reps; r++) {
        const extra = new URLSearchParams({ dur: String(opts.dur) })
        const actions = AUTO_ACTIONS[experiment.id]
        if (actions) extra.set('actions', actions)
        steps.push({
          label: `${experiment.id} · ${condition.label} · r${r}`,
          href: `${conditionHref(experiment, condition, `${opts.tag}-r${r}`)}&${extra}`,
        })
      }
    }
  }
  return steps
}

/** 자동 진행 페이지 주소(i번째 단계) */
export function autoHref(query: URLSearchParams, i: number): string {
  const next = new URLSearchParams(query)
  next.set('i', String(i))
  return `./auto.html?${next}`
}

export function stepHref(step: AutoStep, nextAuto: string): string {
  return `${step.href}&next=${encodeURIComponent(nextAuto)}`
}
