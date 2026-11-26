// 감독자 소유. 떠 있는 origin(:8080)을 통해 Chromium으로 /lab.html을 몇 초 재생하고,
// 서버 요청 로그·비콘·summarize가 서로 맞는지 본다. 사용: node scripts/smoke-origin.mjs [초]
import { readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'

const seconds = Number(process.argv[2] ?? 12)
const base = process.env.LAB_ORIGIN ?? 'http://127.0.0.1:8080'
const run = `smoke-hlsjs-720-${Date.now().toString(36)}`
const url = `${base}/lab.html?engine=hlsjs&quality=720&profile=steady-10m&subs=custom&lang=KO&run=${run}`

const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(url)
await page.waitForTimeout(seconds * 1000)
await page.close() // pagehide → droppedFrames 최종값 비콘
await browser.close()
await new Promise((r) => setTimeout(r, 500))

const jsonl = (f) =>
  readFileSync(new URL(`../results/${f}`, import.meta.url), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const beacons = jsonl('beacons.jsonl').filter((b) => b.run === run)
const session = beacons.find((b) => b.type === 'session')?.session
const requests = jsonl('requests.jsonl').filter((r) => r.sid === session)

const checks = {
  'session 비콘 1개': beacons.filter((b) => b.type === 'session').length === 1,
  'firstFrame 있음': beacons.some((b) => b.type === 'firstFrame'),
  '720 levelSwitched': beacons.some((b) => b.type === 'levelSwitched' && b.height === 720),
  'cue shown 있음': beacons.some((b) => b.type === 'cue' && b.phase === 'shown'),
  'cue shown 어긋남 ±200ms': beacons.filter((b) => b.type === 'cue' && b.phase === 'shown').every((b) => Math.abs(b.offsetMs) <= 200),
  '서버 로그에 같은 sid 요청': requests.length > 0,
  '서버 로그 프로필 steady-10m': requests.length > 0 && requests.every((r) => r.profile === 'steady-10m'),
  '720p 세그먼트를 받음': requests.some((r) => r.rendition === '720p' && /seg_/.test(r.path)),
}
console.log({ run, session, beacons: beacons.length, requests: requests.length })
for (const [k, v] of Object.entries(checks)) console.log(`${v ? 'ok  ' : 'FAIL'} ${k}`)
process.exit(Object.values(checks).every(Boolean) ? 0 : 1)
