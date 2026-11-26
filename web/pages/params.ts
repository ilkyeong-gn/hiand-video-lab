// L2 player 소유. /lab.html 쿼리(LabParams) 읽기와 재생목록 경로 만들기(CONTRACT.md 3절).
import type {
  EngineKind,
  Height,
  LabParams,
  Ladder,
  MediaSource,
  PlaybackSource,
  ProfileName,
  Segments,
  ServiceLanguage,
  SubsKind,
} from '../shared/contract.ts'

export const ENGINES: readonly EngineKind[] = ['native', 'hlsjs', 'hlsjs-mms', 'swap']
export const SUBS_KINDS: readonly SubsKind[] = ['none', 'native', 'custom', 'hls']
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
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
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
 * 쿼리의 src/ladder/segments로 재생목록 경로를 만든다.
 * subs=hls면 자막 렌디션이 든 master-subs.m3u8, profile이 none이 아니면 ?profile= 을 붙인다(origin이 대역폭을 정한다).
 */
export function playbackSourceFor(params: LabParams): PlaybackSource {
  const base = `/media/${params.src}/ladder-${params.ladder}/${params.segments}`
  const query = params.profile === 'none' ? '' : `?profile=${encodeURIComponent(params.profile)}`
  const master = `${base}/${params.subs === 'hls' ? 'master-subs.m3u8' : 'master.m3u8'}${query}`
  const variants: Partial<Record<Height, string>> = {}
  for (const height of laddersHeights(params.ladder)) variants[height] = `${base}/master-${height}p.m3u8${query}`
  return { master, variants }
}

/**
 * LabParams 일부로 /lab.html 링크를 만든다. engine은 늘 적고, 나머지는 기본값과 같으면 빼서 짧게 둔다
 * (기본값이어도 남길 키는 keep으로 준다. 예: E4의 lang).
 */
export function labHref(
  params: Partial<LabParams> & { cap?: boolean },
  keep: readonly (keyof LabParams)[] = [],
): string {
  const query = new URLSearchParams()
  for (const key of Object.keys(DEFAULT_PARAMS) as (keyof LabParams)[]) {
    if (!(key in params)) continue
    const value = params[key]
    const text = value === null ? 'off' : String(value)
    const fallback = DEFAULT_PARAMS[key] === null ? 'off' : String(DEFAULT_PARAMS[key])
    if (text !== fallback || key === 'engine' || keep.includes(key)) query.set(key, text)
  }
  if (params.cap) query.set('cap', '1')
  const text = query.toString()
  return text ? `./lab.html?${text}` : './lab.html'
}
