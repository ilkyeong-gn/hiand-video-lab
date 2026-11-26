// L2 player 소유. 마스터 재생목록에서 화질(높이)과 BANDWIDTH를 읽는다. swap 엔진의 levels()용.
import type { Height } from '../shared/contract.ts'
import { isHeight } from './common.ts'

export interface VariantInfo {
  height: Height
  bitrate: number
  uri: string
}

export function parseMasterPlaylist(text: string): VariantInfo[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
  const out: VariantInfo[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue
    const bandwidth = /(?:^|[:,])BANDWIDTH=(\d+)/.exec(line)
    const resolution = /RESOLUTION=\d+x(\d+)/.exec(line)
    const uri = lines.slice(i + 1).find((next) => next !== '' && !next.startsWith('#'))
    const height = resolution ? Number(resolution[1]) : NaN
    if (!uri || !isHeight(height)) continue
    out.push({ height, bitrate: bandwidth ? Number(bandwidth[1]) : 0, uri })
  }
  return out
}
