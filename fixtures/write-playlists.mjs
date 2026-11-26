// L1 be-stub. ffmpeg가 자른 사다리 폴더 하나에 마스터 재생목록과 HLS 자막 렌디션을 쓴다(CONTRACT.md 3절).
//   master.m3u8          자막 렌디션 없음
//   master-subs.m3u8     EXT-X-MEDIA TYPE=SUBTITLES 포함
//   master-<h>p.m3u8     렌디션 하나만 든 마스터(swap 엔진용)
//   subs/<lang>/index.m3u8 + seg_NNN.vtt (세그먼트별 VTT + X-TIMESTAMP-MAP)
// BANDWIDTH는 실제 세그먼트 크기의 최대 비트레이트, AVERAGE-BANDWIDTH는 평균이다(HLS 저작 규칙).
// 사용: node fixtures/write-playlists.mjs <사다리 폴더> <자막 폴더>
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const LANGS = [
  { file: 'ko', name: '한국어' },
  { file: 'en', name: 'English' },
  { file: 'ja', name: '日本語' },
  { file: 'zh-hans', name: '简体中文' },
  { file: 'zh-hant', name: '繁體中文' },
  { file: 'es', name: 'Español' },
]
const FRAME_RATE = '30.000'

/** 미디어 재생목록의 세그먼트 목록 [{uri, duration}] */
export function readMediaPlaylist(text) {
  const segs = []
  let dur = null
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (line.startsWith('#EXTINF:')) dur = Number(line.slice(8).split(',')[0])
    else if (line && !line.startsWith('#') && dur !== null) {
      segs.push({ uri: line, duration: dur })
      dur = null
    }
  }
  return segs
}

function attrs(line) {
  const out = {}
  for (const m of line.slice(line.indexOf(':') + 1).matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) out[m[1]] = m[2]
  return out
}

/** ffmpeg가 쓴 master.m3u8에서 렌디션 목록 {name, uri, resolution, codecs} */
function readFfmpegMaster(text) {
  const lines = text.split('\n').map((l) => l.trim())
  const out = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue
    const a = attrs(lines[i])
    const uri = lines[i + 1]
    out.push({ name: uri.split('/')[0], uri, resolution: a.RESOLUTION, codecs: a.CODECS })
  }
  return out
}

function bandwidth(dir, rendition) {
  const segs = readMediaPlaylist(readFileSync(join(dir, rendition.uri), 'utf8'))
  const base = join(dir, rendition.name)
  let peak = 0
  let bytes = 0
  let total = 0
  for (const s of segs) {
    const size = statSync(join(base, s.uri)).size
    peak = Math.max(peak, (size * 8) / s.duration)
    bytes += size
    total += s.duration
  }
  return { peak: Math.ceil(peak), average: Math.ceil((bytes * 8) / total), segs }
}

/**
 * X-TIMESTAMP-MAP의 MPEGTS: 첫 세그먼트 첫 비디오 프레임의 타임스탬프(90kHz). 큐 시각은 원본 영상 시각
 * (testsrc 타임스탬프 0 = 첫 비디오 프레임)으로 적었으므로 LOCAL 0을 첫 비디오 프레임에 붙인다.
 * TS는 AAC 프라이밍 때문에 오디오가 비디오보다 21ms 먼저 시작한다(비디오 1.421333s, 오디오 1.4s).
 * hls.js는 큐를 (MPEGTS - initPTS)만큼 옮기므로 이 값이면 큐가 화면의 같은 프레임에 맞는다.
 * fMP4는 hls.js처럼 편집 목록을 무시한 원래 값(tfdt)을 본다.
 */
function firstVideoTimestamp90k(dir, rendition, firstSeg) {
  const base = join(dir, rendition.name)
  const seg = join(base, firstSeg)
  const args = ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=start_time', '-of', 'csv=p=0']
  let input = seg
  if (seg.endsWith('.m4s')) {
    const init = readdirSync(base).find((f) => /^init.*\.mp4$/.test(f))
    input = `concat:${join(base, init)}|${seg}`
    args.unshift('-ignore_editlist', '1')
  }
  const start = execFileSync('ffprobe', [...args, input], { encoding: 'utf8' }).trim()
  if (!/^\d+(\.\d+)?$/.test(start)) throw new Error(`no video start_time for ${input}: ${start}`)
  return Math.round(Number(start) * 90000)
}

export function parseVtt(text) {
  const cues = []
  for (const block of text.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n').filter(Boolean)
    const ti = lines.findIndex((l) => l.includes('-->'))
    if (ti < 0) continue
    const [a, b] = lines[ti].split('-->').map((s) => toSec(s.trim().split(/\s+/)[0]))
    cues.push({ id: ti > 0 ? lines[ti - 1] : '', start: a, end: b, timing: lines[ti], text: lines.slice(ti + 1).join('\n') })
  }
  return cues
}

function toSec(ts) {
  const p = ts.split(':').map(Number)
  return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]
}

function writeSubs(dir, subsDir, segs, mpegts) {
  rmSync(join(dir, 'subs'), { recursive: true, force: true })
  const target = Math.ceil(Math.max(...segs.map((s) => s.duration)))
  for (const { file } of LANGS) {
    const cues = parseVtt(readFileSync(join(subsDir, `${file}.vtt`), 'utf8'))
    const out = join(dir, 'subs', file)
    mkdirSync(out, { recursive: true })
    let pl = `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:${target}\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n`
    let t0 = 0
    segs.forEach((s, i) => {
      const t1 = t0 + s.duration
      const name = `seg_${String(i).padStart(3, '0')}.vtt`
      let body = `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:${mpegts},LOCAL:00:00:00.000\n`
      for (const c of cues) if (c.start < t1 - 1e-6 && c.end > t0 + 1e-6) body += `\n${c.id}\n${c.timing}\n${c.text}\n`
      writeFileSync(join(out, name), body)
      pl += `#EXTINF:${s.duration.toFixed(6)},\n${name}\n`
      t0 = t1
    })
    writeFileSync(join(out, 'index.m3u8'), `${pl}#EXT-X-ENDLIST\n`)
  }
}

export function writePlaylists(dir, subsDir) {
  const renditions = readFfmpegMaster(readFileSync(join(dir, 'master.m3u8'), 'utf8'))
  if (!renditions.length) throw new Error(`no renditions in ${dir}/master.m3u8`)
  const fmp4 = existsSync(join(dir, renditions[0].name, 'seg_000.m4s'))
  const head = `#EXTM3U\n#EXT-X-VERSION:${fmp4 ? 7 : 3}\n#EXT-X-INDEPENDENT-SEGMENTS\n`
  const inf = (r, extra = '') =>
    `#EXT-X-STREAM-INF:BANDWIDTH=${r.bw.peak},AVERAGE-BANDWIDTH=${r.bw.average},RESOLUTION=${r.resolution},` +
    `CODECS=${r.codecs},FRAME-RATE=${FRAME_RATE}${extra}\n${r.uri}\n`
  for (const r of renditions) r.bw = bandwidth(dir, r)

  writeFileSync(join(dir, 'master.m3u8'), head + renditions.map((r) => inf(r)).join(''))
  for (const r of renditions) writeFileSync(join(dir, `master-${r.name}.m3u8`), head + inf(r))

  const segs = renditions[0].bw.segs
  const mpegts = firstVideoTimestamp90k(dir, renditions[0], segs[0].uri)
  writeSubs(dir, subsDir, segs, mpegts)
  const media = LANGS.map(
    (l, i) =>
      `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${l.name}",LANGUAGE="${l.file}",` +
      `DEFAULT=${i === 0 ? 'YES' : 'NO'},AUTOSELECT=YES,FORCED=NO,URI="subs/${l.file}/index.m3u8"\n`,
  ).join('')
  writeFileSync(join(dir, 'master-subs.m3u8'), head + media + renditions.map((r) => inf(r, ',SUBTITLES="subs"')).join(''))

  return { renditions: renditions.map((r) => ({ name: r.name, ...r.bw, segs: r.bw.segs.length })), mpegts }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, subsDir] = process.argv.slice(2)
  const r = writePlaylists(dir, subsDir)
  for (const v of r.renditions)
    console.log(`  ${v.name}: ${v.segs} segs, BANDWIDTH=${v.peak} AVERAGE-BANDWIDTH=${v.average}`)
  console.log(`  subs: ${LANGS.length} langs, X-TIMESTAMP-MAP MPEGTS=${r.mpegts}`)
}
