// 감독자 소유(P3 추가 검증). /seq.html이 차례로 돌릴 /lab.html 주소 목록(순수 함수).
// i18n : 6개 언어 × 자막 방식(custom·native)로 두 줄 큐(c10)·긴 큐(c12)에서 멈춘다
// fs-*  : 전체화면 방식 × 자막 방식(native·custom·frame·hls)로 같은 큐에서 멈춘다. fs-native·fs-element는 스크립트로 시도(사용자 동작 없음)
// fs-tap: 같은 큐에서 25초 멈춰 두고, 그 사이 사람(또는 adb 탭)이 전체화면 버튼을 누른다(사용자 동작 있음)
import type { EngineKind, ServiceLanguage, SubsKind } from '../shared/contract.ts'
import { LANGUAGES } from './params.ts'

export type PlanName = 'i18n' | 'fs-web' | 'fs-native' | 'fs-element' | 'fs-tap'

export interface SeqStep {
  label: string
  href: string
}

const HOLD = 'holds=10.5,12.5&holdMs=4000&dur=26'
const FS_SUBS: Exclude<SubsKind, 'none'>[] = ['native', 'custom', 'frame', 'hls']

export function buildSeq(plan: PlanName, engine: EngineKind, tag: string): SeqStep[] {
  const lab = (subs: string, lang: ServiceLanguage, extra: string, run: string) =>
    `./lab.html?engine=${engine}&subs=${subs}&lang=${lang}&quality=auto&run=${run}&${HOLD}${extra}`
  if (plan === 'i18n') {
    return (['custom', 'native'] as const).flatMap((subs) =>
      LANGUAGES.map((lang) => ({
        label: `i18n · ${subs} · ${lang}`,
        href: lab(subs, lang, '', `I18N-${engine}-${subs}-${lang}-${tag}`),
      })),
    )
  }
  if (plan === 'fs-tap') {
    return FS_SUBS.map((subs) => ({
      label: `fs-tap · ${subs}`,
      href: `./lab.html?engine=${engine}&subs=${subs}&lang=KO&quality=auto&run=TAP-${engine}-${subs}-${tag}&holds=10.5&holdMs=25000&dur=45`,
    }))
  }
  const fs = plan.slice(3) // web | native | element
  return FS_SUBS.map((subs) => ({
    label: `fs=${fs} · ${subs}`,
    href: lab(subs, 'KO', `&fs=${fs}`, `FS-${fs}-${engine}-${subs}-${tag}`),
  }))
}

export function parsePlan(value: string | null): PlanName {
  return value === 'fs-web' || value === 'fs-native' || value === 'fs-element' || value === 'fs-tap' ? value : 'i18n'
}
