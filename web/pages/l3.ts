// L2 player 소유. L3(subs-hud) 모듈을 동적으로 불러온다. 없거나 이름이 빠졌으면 그 기능만 끈다.
// import('../subs/index.ts')를 그대로 쓰면 파일이 없을 때 Vite 빌드가 깨진다. import.meta.glob은
// 파일이 있으면 동적 import 청크로 묶고, 없으면 빈 객체를 줘서 빌드가 깨지지 않는다.
import type { BeaconSender, HudSink, SubsKind, SubtitleRenderer } from '../shared/contract.ts'

export interface L3Exports {
  createRenderer?: (kind: SubsKind) => SubtitleRenderer | null | undefined
  createHud?: (container: HTMLElement) => HudSink
  createBeacon?: (run: string, session: string) => BeaconSender
}

export interface L3Modules {
  createRenderer?: L3Exports['createRenderer']
  createHud?: L3Exports['createHud']
  createBeacon?: L3Exports['createBeacon']
  /** 못 불러온 모듈과 이유. 화면과 비콘 note에 남긴다 */
  missing: string[]
}

const subsModules = import.meta.glob<L3Exports>('../subs/index.ts')
const hudModules = import.meta.glob<L3Exports>('../hud/index.ts')

async function loadOne(
  modules: Record<string, () => Promise<L3Exports>>,
  path: string,
  missing: string[],
): Promise<L3Exports> {
  const loader = modules[path]
  if (!loader) {
    missing.push(`${path} 없음`)
    return {}
  }
  try {
    return await loader()
  } catch (err) {
    missing.push(`${path} 불러오기 실패: ${err instanceof Error ? err.message : String(err)}`)
    return {}
  }
}

function fn<K extends keyof L3Exports>(name: K, mods: L3Exports[], missing: string[]): L3Exports[K] {
  for (const mod of mods) {
    const value = mod[name]
    if (typeof value === 'function') return value
  }
  missing.push(`${name} 없음`)
  return undefined
}

export async function loadL3(): Promise<L3Modules> {
  const missing: string[] = []
  const [subs, hud] = await Promise.all([
    loadOne(subsModules, '../subs/index.ts', missing),
    loadOne(hudModules, '../hud/index.ts', missing),
  ])
  return {
    // 이름이 다른 모듈에 있어도 찾는다(자막은 subs 먼저, HUD·비콘은 hud 먼저).
    createRenderer: fn('createRenderer', [subs, hud], missing),
    createHud: fn('createHud', [hud, subs], missing),
    createBeacon: fn('createBeacon', [hud, subs], missing),
    missing,
  }
}
