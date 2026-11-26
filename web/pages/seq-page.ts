// 감독자 소유(P3 추가 검증). /seq.html: 목록의 i번째 /lab.html로 넘어가고, 끝나면 다음 단계로 돌아온다.
import type { EngineKind } from '../shared/contract.ts'
import { ENGINES } from './params.ts'
import { buildSeq, parsePlan } from './seq.ts'

const query = new URLSearchParams(location.search)
const plan = parsePlan(query.get('plan'))
const engineText = query.get('engine') ?? 'native'
const engine: EngineKind = (ENGINES as readonly string[]).includes(engineText) ? (engineText as EngineKind) : 'native'
const tag = query.get('tag') ?? 'seq'
const i = Math.max(0, Math.floor(Number(query.get('i') ?? 0)) || 0)
const wait = Number(query.get('wait') ?? 3)
const steps = buildSeq(plan, engine, tag)
const app = document.querySelector<HTMLElement>('#app') ?? document.body
const done = i >= steps.length

const h1 = document.createElement('h1')
h1.textContent = done ? `완료 · ${plan} (${steps.length})` : `${plan} ${i + 1} / ${steps.length}`
h1.dataset.role = 'seq-title'
const list = document.createElement('ol')
steps.forEach((step, index) => {
  const li = document.createElement('li')
  li.textContent = `${index < i ? '✓ ' : index === i ? '▶ ' : ''}${step.label}`
  list.append(li)
})
app.replaceChildren(h1, list)

// 끝나면 then(다음 연쇄 주소)으로 간다
const then = query.get('then')
if (done && then) window.setTimeout(() => location.assign(then), Math.max(0, wait) * 1000)

if (!done) {
  const next = new URLSearchParams(query)
  next.set('i', String(i + 1))
  const target = `${steps[i]!.href}&next=${encodeURIComponent(`./seq.html?${next}`)}`
  window.setTimeout(() => location.assign(target), Math.max(0, wait) * 1000)
}
