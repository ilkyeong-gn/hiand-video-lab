// 감독자 소유(P3). /auto.html: 조건 목록을 보여 주고 i번째 조건으로 자동으로 넘어간다.
import { autoHref, buildSteps, parseAutoOptions, stepHref } from './auto.ts'

const query = new URLSearchParams(location.search)
const opts = parseAutoOptions(query)
const steps = buildSteps(opts)
const app = document.querySelector<HTMLElement>('#app') ?? document.body
const done = opts.i >= steps.length
const remaining = Math.max(0, steps.length - opts.i)
const etaMin = Math.round((remaining * (opts.dur + 10)) / 60)

app.innerHTML = ''
const h1 = document.createElement('h1')
h1.textContent = done ? `자동 진행 완료 (${steps.length}회차)` : `자동 진행 ${opts.i + 1} / ${steps.length}`
const meta = document.createElement('p')
meta.className = 'meta'
meta.textContent = `suite=${opts.suite.join(',')} · engines=${opts.engines.join(',')} · reps=${opts.reps} · dur=${opts.dur}s · tag=${opts.tag}${done ? '' : ` · 남은 시간 약 ${etaMin}분`}`
const status = document.createElement('p')
status.dataset.role = 'auto-status'
status.textContent = done ? '맥에서 pnpm summarize로 결과 표를 본다.' : `${opts.wait}초 뒤 시작한다.`
const controls = document.createElement('p')
const go = document.createElement('button')
go.textContent = '지금 시작'
const stop = document.createElement('button')
stop.textContent = '멈춤'
controls.append(go, ' ', stop)
const list = document.createElement('ol')
list.className = 'experiments'
steps.forEach((step, index) => {
  const li = document.createElement('li')
  li.textContent = `${index < opts.i ? '✓ ' : index === opts.i ? '▶ ' : ''}${step.label}`
  if (index === opts.i) li.dataset.current = 'true'
  list.append(li)
})
app.append(h1, meta, status, ...(done ? [] : [controls]), list)

if (!done) {
  const step = steps[opts.i]!
  const target = stepHref(step, autoHref(query, opts.i + 1))
  let timer = window.setTimeout(() => location.assign(target), opts.wait * 1000)
  go.addEventListener('click', () => location.assign(target))
  stop.addEventListener('click', () => {
    window.clearTimeout(timer)
    timer = 0
    status.textContent = '멈췄다. "지금 시작"을 누르면 이 단계부터 이어 간다.'
  })
}
