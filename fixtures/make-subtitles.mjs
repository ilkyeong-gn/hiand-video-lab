// L1 be-stub. fixtures/subtitles/<lang>.vtt 6개를 만든다(만든 파일은 커밋한다. make-ladder.sh가 media/subtitles/로 복사).
// 규칙(CONTRACT.md 3절): 2초마다 큐, ID c<초>(두 자리 이상), 문장 앞에 예정 시각 [SS.s].
// 언어마다 두 줄 큐, 긴 문장(CJK 언어는 CJK 문장), 0.8초 짧은 큐를 한 번씩 넣는다. 번역 품질은 상관없다(시각 측정용).
// 사용: node fixtures/make-subtitles.mjs [길이초=180]
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'subtitles')
const DURATION = Number(process.argv[2] ?? 180)
const STEP = 2
const NORMAL = 1.8
const SHORT = 0.8
export const SPECIAL = { twoLine: 10, long: 12, short: 14 }

const TEXT = {
  ko: {
    cue: (n) => `자막 ${n}`,
    twoLine: (n) => `두 줄 자막 ${n}\n둘째 줄입니다`,
    long: (n) => `이 문장은 화면 폭을 넘는 긴 자막이 어떻게 줄바꿈되고 얼마나 오래 보이는지 확인하려고 일부러 길게 늘여 쓴 한국어 문장입니다 ${n}`,
    short: (n) => `짧은 자막 ${n}`,
  },
  en: {
    cue: (n) => `cue ${n}`,
    twoLine: (n) => `Two-line cue ${n}\nThis is the second line`,
    long: (n) => `This deliberately long English sentence checks how a subtitle that is wider than the video wraps onto the next line ${n}`,
    short: (n) => `Short cue ${n}`,
  },
  ja: {
    cue: (n) => `字幕 ${n}`,
    twoLine: (n) => `二行の字幕 ${n}\nこれは二行目です`,
    long: (n) => `この文は画面の幅を超える長い字幕がどのように折り返されるかを確かめるためにわざと長く書いた日本語の文章です ${n}`,
    short: (n) => `短い字幕 ${n}`,
  },
  'zh-hans': {
    cue: (n) => `字幕 ${n}`,
    twoLine: (n) => `两行字幕 ${n}\n这是第二行`,
    long: (n) => `这句话故意写得很长，用来检查超过画面宽度的长字幕会如何换行以及是否会遮住画面中的重要内容 ${n}`,
    short: (n) => `短字幕 ${n}`,
  },
  'zh-hant': {
    cue: (n) => `字幕 ${n}`,
    twoLine: (n) => `兩行字幕 ${n}\n這是第二行`,
    long: (n) => `這句話故意寫得很長，用來檢查超過畫面寬度的長字幕會如何換行以及是否會遮住畫面中的重要內容 ${n}`,
    short: (n) => `短字幕 ${n}`,
  },
  es: {
    cue: (n) => `subtítulo ${n}`,
    twoLine: (n) => `Subtítulo de dos líneas ${n}\nEsta es la segunda línea`,
    long: (n) => `Esta frase en español es deliberadamente larga para comprobar cómo se divide un subtítulo más ancho que el vídeo ${n}`,
    short: (n) => `Subtítulo corto ${n}`,
  },
}

export const vttTime = (sec) => {
  const ms = Math.round(sec * 1000)
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor(ms / 60_000) % 60
  const s = Math.floor(ms / 1000) % 60
  const pad = (v, n = 2) => String(v).padStart(n, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`
}

function build(lang) {
  const t = TEXT[lang]
  let out = 'WEBVTT\n'
  for (let s = 0; s < DURATION; s += STEP) {
    const kind = s === SPECIAL.twoLine ? 'twoLine' : s === SPECIAL.long ? 'long' : s === SPECIAL.short ? 'short' : 'cue'
    const end = Math.min(s + (kind === 'short' ? SHORT : NORMAL), DURATION)
    const id = `c${String(s).padStart(2, '0')}`
    const stamp = `[${String(s).padStart(2, '0')}.0]`
    out += `\n${id}\n${vttTime(s)} --> ${vttTime(end)}\n${stamp} ${t[kind](s)}\n`
  }
  return out
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(OUT, { recursive: true })
  for (const lang of Object.keys(TEXT)) {
    writeFileSync(join(OUT, `${lang}.vtt`), build(lang))
    console.log(`${join(OUT, `${lang}.vtt`)}`)
  }
}
