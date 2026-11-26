// L2 player 소유. /lab.html 쿼리(LabParams) 읽기와 재생목록 경로 만들기(CONTRACT.md 3절).
import type {
  EngineKind,
  Height,
  LabParams,
  Ladder,
  LevelChoice,
  MediaSource,
  PlaybackSource,
  ProfileName,
  Segments,
  ServiceLanguage,
  SubsKind,
} from '../shared/contract.ts'
import { isHeight } from '../player/common.ts'

export type QualityParam = NonNullable<LabParams['quality']>

export const ENGINES: readonly EngineKind[] = ['native', 'hlsjs', 'hlsjs-mms', 'swap']
export const SUBS_KINDS: readonly SubsKind[] = ['none', 'native', 'custom', 'hls', 'frame']
export const LANGUAGES: readonly ServiceLanguage[] = ['KO', 'EN', 'JA', 'ZH_HANS', 'ZH_HANT', 'ES']
const SOURCES: readonly MediaSource[] = ['pattern', 'tos']
const LADDERS: readonly Ladder[] = ['2', '4']
const SEGMENTS: readonly Segments[] = ['fmp4', 'ts']
const PROFILES: readonly ProfileName[] = ['none', 'steady-10m', 'step-down', 'outage', 'lte-trace']

export const DEFAULT_PARAMS: LabParams = {
  engine: 'native',
  src: 'pattern',
  ladder: '4',
  segments: 'fmp4',
  subs: 'custom',
  lang: 'KO',
  profile: 'none',
  content: 'demo',
  run: 'dev',
  quality: 'saved',
  cap: false,
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

/** 'auto' | '1080' | '720' … 를 LevelChoice로. 모르는 값은 null */
export function parseQuality(value: string | null): LevelChoice | null {
  if (value === 'auto') return 'auto'
  const height = Number(value)
  return value !== null && value !== '' && isHeight(height) ? height : null
}

/** 쿼리 quality=auto|1080|…|saved. 없거나 모르는 값은 saved(CONTRACT.md 7절) */
export function parseQualityParam(value: string | null): QualityParam {
  return value === 'saved' ? 'saved' : (parseQuality(value) ?? 'saved')
}

/** 'KO', 'ko', 'zh-hans', 'ZH_HANS' 모두 받는다. 'off'는 null, 모르는 값은 undefined */
export function parseLanguage(value: string | null): ServiceLanguage | null | undefined {
  if (value === null) return undefined
  if (value.toLowerCase() === 'off') return null
  const normalized = value.trim().toUpperCase().replace(/-/g, '_')
  return (LANGUAGES as readonly string[]).includes(normalized) ? (normalized as ServiceLanguage) : undefined
}

export function parseLabParams(search: string | URLSearchParams): LabParams {
  const query = typeof search === 'string' ? new URLSearchParams(search) : search
  const lang = parseLanguage(query.get('lang'))
  const content = query.get('content')
  const run = query.get('run')?.trim()
  return {
    engine: pick(query.get('engine'), ENGINES, DEFAULT_PARAMS.engine),
    src: pick(query.get('src'), SOURCES, DEFAULT_PARAMS.src),
    ladder: pick(query.get('ladder'), LADDERS, DEFAULT_PARAMS.ladder),
    segments: pick(query.get('segments'), SEGMENTS, DEFAULT_PARAMS.segments),
    subs: pick(query.get('subs'), SUBS_KINDS, DEFAULT_PARAMS.subs),
    lang: lang === undefined ? DEFAULT_PARAMS.lang : lang,
    profile: pick(query.get('profile'), PROFILES, DEFAULT_PARAMS.profile),
    content: content && /^[a-z0-9-]+$/.test(content) ? content : DEFAULT_PARAMS.content,
    run: run ? run.slice(0, 120) : DEFAULT_PARAMS.run,
    // 선택 필드지만 늘 채워서 session 비콘 params로 조건을 구분하게 한다.
    quality: parseQualityParam(query.get('quality')),
    cap: query.get('cap') === '1' || query.get('cap') === 'true',
  }
}

/** 쿼리에 lang이 제대로 있으면 저장값보다 쿼리가 이긴다 */
export function hasExplicitLanguage(search: string | URLSearchParams): boolean {
  const query = typeof search === 'string' ? new URLSearchParams(search) : search
  return parseLanguage(query.get('lang')) !== undefined
}

export function laddersHeights(ladder: Ladder): Height[] {
  return ladder === '2' ? [1080, 720] : [1080, 720, 480, 360]
}

/**
 * 쿼리의 src/ladder/segments로 재생목록 경로를 만든다. subs=hls면 자막 렌디션이 든 master-subs.m3u8.
 * master 주소에는 profile(none이 아닐 때)과 sid=<session>(CMCD sid와 같은 값)을 붙인다.
 * origin이 둘을 하위 URI에 이어 붙이고, 대역폭과 요청 로그를 sid로 나눈다(CONTRACT.md 7절).
 */
export function playbackSourceFor(params: LabParams, session?: string): PlaybackSource {
  const base = `/media/${params.src}/ladder-${params.ladder}/${params.segments}`
  const search = new URLSearchParams()
  if (params.profile !== 'none') search.set('profile', params.profile)
  if (session) search.set('sid', session)
  const query = search.size ? `?${search.toString()}` : ''
  const master = `${base}/${params.subs === 'hls' ? 'master-subs.m3u8' : 'master.m3u8'}${query}`
  const variants: Partial<Record<Height, string>> = {}
  for (const height of laddersHeights(params.ladder)) variants[height] = `${base}/master-${height}p.m3u8${query}`
  return { master, variants }
}

/**
 * LabParams 일부로 /lab.html 링크를 만든다. engine은 늘 적고, 나머지는 기본값과 같으면 빼서 짧게 둔다
 * (기본값이어도 남길 키는 keep으로 준다. 예: E4의 lang).
 */
export function labHref(params: Partial<LabParams>, keep: readonly (keyof LabParams)[] = []): string {
  const query = new URLSearchParams()
  const textOf = (value: LabParams[keyof LabParams]) =>
    value === null ? 'off' : value === true ? '1' : value === false ? '0' : String(value)
  for (const key of Object.keys(DEFAULT_PARAMS) as (keyof LabParams)[]) {
    if (!(key in params) || params[key] === undefined) continue
    const text = textOf(params[key])
    if (key === 'cap' && text !== '1') continue // cap은 켤 때만 cap=1
    if (text !== textOf(DEFAULT_PARAMS[key]) || key === 'engine' || keep.includes(key)) query.set(key, text)
  }
  const text = query.toString()
  return text ? `./lab.html?${text}` : './lab.html'
}
