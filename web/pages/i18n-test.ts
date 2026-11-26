// 감독자 소유(P3 추가 검증 2). 한자 통합(Han unification): 같은 코드 포인트라도 lang에 따라 일본·간체·번체·한국 글꼴 모양이 다르다.
// 자막 칸에 lang이 없으면 문서 언어(ko)를 따라 일본어·중국어 자막이 한국식 한자 모양으로 나온다. 줄마다 실제 고른 글꼴 이름도 보인다.
const SAMPLE = '直 骨 角 海 写 次 令 返 誤 画'
const ROWS: { label: string; lang: string | null }[] = [
  { label: 'lang 없음 (문서 ko)', lang: null },
  { label: 'ja', lang: 'ja' },
  { label: 'zh-Hans', lang: 'zh-Hans' },
  { label: 'zh-Hant', lang: 'zh-Hant' },
  { label: 'ko', lang: 'ko' },
]

const app = document.querySelector<HTMLElement>('#app') ?? document.body
const title = document.createElement('h1')
title.textContent = '한자 글꼴 확인 (같은 글자, lang만 다름)'
app.append(title)
for (const row of ROWS) {
  const wrap = document.createElement('div')
  wrap.className = 'row'
  const label = document.createElement('div')
  label.className = 'label'
  label.textContent = row.label
  const glyphs = document.createElement('div')
  glyphs.className = 'glyphs'
  if (row.lang) glyphs.lang = row.lang
  glyphs.textContent = SAMPLE
  wrap.append(label, glyphs)
  app.append(wrap)
}
const ua = document.createElement('p')
ua.className = 'ua'
ua.textContent = navigator.userAgent
app.append(ua)

// 자동 진행: next가 있으면 wait초(기본 8) 뒤 그리로 간다(화면 캡처 틈)
{
  const q = new URLSearchParams(location.search)
  const next = q.get('next')
  if (next) window.setTimeout(() => location.assign(next), Math.max(0, Number(q.get('wait') ?? 8)) * 1000)
}
