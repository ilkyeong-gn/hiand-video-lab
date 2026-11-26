// L2 player 소유. 실행 순서표(/): P0 실험을 조건별 /lab.html 링크로 둔다. 앱 셸이 이 화면을 연다.
// run 꼬리표(기기-회차)를 입력하면 링크마다 run=<실험ID>-<조건 키>-<꼬리표>가 붙는다(조건마다 다르다).
import { conditionHref, P0_EXPERIMENTS, runIdFor } from './experiments.ts'
import { readStored, writeStored } from './storage.ts'

const TAIL_KEY = 'video-lab.run-tail'

const app = document.querySelector<HTMLElement>('#app') ?? document.body

const input = document.createElement('input')
input.type = 'text'
input.id = 'run-tail'
input.placeholder = '예: sim-ios27-r1'
input.autocapitalize = 'off'
input.autocomplete = 'off'
input.spellcheck = false
input.value = readStored(TAIL_KEY) ?? ''

const label = document.createElement('label')
label.htmlFor = input.id
label.textContent = 'run 꼬리표 (기기-회차). 링크의 run은 <실험 ID>-<조건 키>-<꼬리표>'

const header = document.createElement('header')
const title = document.createElement('h1')
title.textContent = 'HIAND-1518 video-lab 실행 순서표 (P0)'
header.append(title, label, input)

const list = document.createElement('ol')
list.className = 'experiments'

function render(): void {
  const tail = input.value
  list.replaceChildren(
    ...P0_EXPERIMENTS.map((experiment) => {
      const item = document.createElement('li')
      item.dataset.experiment = experiment.id

      const heading = document.createElement('h2')
      heading.textContent = `${experiment.id} · ${experiment.title}`
      const meta = document.createElement('p')
      meta.className = 'meta'
      meta.textContent = `${experiment.target} · 지표: ${experiment.metric} · 통과: ${experiment.pass} · quality=${experiment.quality}`

      const links = document.createElement('ul')
      for (const condition of experiment.conditions) {
        const li = document.createElement('li')
        const a = document.createElement('a')
        a.href = conditionHref(experiment, condition, tail)
        a.textContent = condition.label
        const run = document.createElement('code')
        run.className = 'run'
        run.textContent = ` run=${runIdFor(experiment, condition, tail)}`
        li.append(a, run)
        links.append(li)
      }
      item.append(heading, meta, links)
      return item
    }),
  )
}

input.addEventListener('input', () => {
  writeStored(TAIL_KEY, input.value)
  render()
})

app.replaceChildren(header, list)
render()
