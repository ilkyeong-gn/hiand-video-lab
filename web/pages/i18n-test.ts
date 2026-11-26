// 감독자 소유(P3 추가 검증 2). 한자 통합(Han unification): 같은 코드 포인트라도 lang에 따라 일본·간체·번체·한국 글꼴 모양이 다르다.
// 자막 칸에 lang이 없으면 문서 언어(ko)를 따라 일본어·중국어 자막이 한국식 한자 모양으로 나온다. 줄마다 실제 고른 글꼴 이름도 보인다.
// mode=track: 같은 글자를 기본 <track>(플랫폼이 그리는 자막)으로 띄운다. 트랙 언어(srclang)가 글꼴 고르기에 쓰이는지 본다.
//             iOS 기본 전체화면 플레이어 자막은 이 기본 렌더링을 쓰므로 그때의 한자 모양을 미리 볼 수 있다.
const SAMPLE = '直 骨 角 海 写 次 令 返 誤 画'
const TRACK_SAMPLE = '直 骨 角 令 次 返'
const ROWS: { label: string; lang: string | null }[] = [
  { label: 'lang 없음 (문서 ko)', lang: null },
  { label: 'ja', lang: 'ja' },
  { label: 'zh-Hans', lang: 'zh-Hans' },
  { label: 'zh-Hant', lang: 'zh-Hant' },
  { label: 'ko', lang: 'ko' },
]

const query = new URLSearchParams(location.search)
const trackMode = query.get('mode') === 'track'
const app = document.querySelector<HTMLElement>('#app') ?? document.body
const title = document.createElement('h1')
title.textContent = trackMode ? '한자 글꼴 확인 · 기본 <track> (srclang만 다름)' : '한자 글꼴 확인 (같은 글자, lang만 다름)'
app.append(title)

for (const row of ROWS) {
  const wrap = document.createElement('div')
  wrap.className = 'row'
  const label = document.createElement('div')
  label.className = 'label'
  label.textContent = trackMode ? `srclang ${row.lang ?? '없음'}` : row.label
  wrap.append(label)
  if (trackMode) {
    wrap.append(trackVideo(row.lang))
  } else {
    const glyphs = document.createElement('div')
    glyphs.className = 'glyphs'
    if (row.lang) glyphs.lang = row.lang
    glyphs.textContent = SAMPLE
    wrap.append(glyphs)
  }
  app.append(wrap)
}
const ua = document.createElement('p')
ua.className = 'ua'
ua.textContent = navigator.userAgent
app.append(ua)

/** 회색 바탕 영상 하나에 큐 하나(0초~끝)를 늘 보이게 띄운다. 멈춘 채 1초 지점을 보여 준다. */
function trackVideo(lang: string | null): HTMLVideoElement {
  const video = document.createElement('video')
  video.className = 'track-video'
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  video.src = './glyph-bg.mp4'
  const track = video.addTextTrack('subtitles', lang ?? 'none', lang ?? '')
  track.mode = 'showing'
  track.addCue(new VTTCue(0, 3600, TRACK_SAMPLE))
  video.addEventListener('loadedmetadata', () => (video.currentTime = 1), { once: true })
  return video
}

// 자동 진행: next가 있으면 wait초(기본 8) 뒤 그리로 간다(화면 캡처 틈)
{
  const next = query.get('next')
  if (next) window.setTimeout(() => location.assign(next), Math.max(0, Number(query.get('wait') ?? 8)) * 1000)
}
