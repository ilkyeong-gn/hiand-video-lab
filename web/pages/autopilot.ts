// 감독자 소유(P3, 2026-11-26). /lab.html 자동 진행 쿼리 읽기.
// actions=15:720,35:1080:i,75:auto  — 첫 playing 뒤 N초에 화질을 고른다(:i는 immediate, 없으면 smooth)
// dur=90                            — 첫 playing 뒤 90초에 끝낸다
// next=<같은 출처 주소>               — 끝나면 그 주소로 간다(자동 진행 연쇄)
import type { LevelChoice } from '../shared/contract.ts'
import { isHeight } from '../player/common.ts'

export interface AutopilotAction {
  at: number
  choice: LevelChoice
  mode: 'smooth' | 'immediate'
}

export interface AutopilotPlan {
  actions: AutopilotAction[]
  dur: number | null
  next: string | null
}

export function parseActions(text: string | null): AutopilotAction[] {
  if (!text) return []
  const actions: AutopilotAction[] = []
  for (const part of text.split(',')) {
    const [atText = '', choiceText = '', modeText] = part.trim().split(':')
    const at = Number(atText)
    if (atText === '' || !Number.isFinite(at) || at < 0) continue
    const height = Number(choiceText)
    const choice: LevelChoice | null = choiceText === 'auto' ? 'auto' : isHeight(height) ? height : null
    if (choice === null) continue
    actions.push({ at, choice, mode: modeText === 'i' ? 'immediate' : 'smooth' })
  }
  return actions.sort((a, b) => a.at - b.at)
}

export function formatActions(actions: AutopilotAction[]): string {
  return actions.map((a) => `${a.at}:${a.choice}${a.mode === 'immediate' ? ':i' : ''}`).join(',')
}

/** holds=10.5,12.5 — 그 미디어 시각에 멈춰 holdMs(기본 4000)만큼 두었다가 다시 재생한다(화면 캡처용) */
export function parseHolds(query: URLSearchParams): { holds: number[]; holdMs: number } {
  const holds = (query.get('holds') ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b)
  const ms = Number(query.get('holdMs'))
  return { holds, holdMs: query.get('holdMs') !== null && Number.isFinite(ms) && ms > 0 ? ms : 4000 }
}

export function parseAutopilot(query: URLSearchParams, origin: string): AutopilotPlan {
  const durValue = Number(query.get('dur'))
  const dur = query.get('dur') !== null && Number.isFinite(durValue) && durValue > 0 ? durValue : null
  let next: string | null = null
  const nextText = query.get('next')
  if (nextText) {
    try {
      const url = new URL(nextText, origin)
      if (url.origin === origin) next = url.href
    } catch {
      next = null
    }
  }
  return { actions: parseActions(query.get('actions')), dur, next }
}
