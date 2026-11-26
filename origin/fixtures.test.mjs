// fixtures/check-ladder.mjs 시험: 키프레임 2초 격자 검사. media/가 있으면(pnpm fixtures 뒤) 실제 네 벌도 확인한다.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gridProblems } from '../fixtures/check-ladder.mjs'

const ROOT = join(fileURLToPath(import.meta.url), '..', '..')
const LADDERS = ['ladder-4/fmp4', 'ladder-4/ts', 'ladder-2/fmp4', 'ladder-2/ts'].map((l) => join(ROOT, 'media', 'pattern', l))

describe('gridProblems', () => {
  test('2초마다 모든 칸에 있으면 통과(시작 시각이 0이 아니어도)', () => {
    assert.deepEqual(gridProblems([0, 2, 4, 6, 8], 2, 10), [])
    assert.deepEqual(gridProblems([1.421333, 3.421333, 5.421333], 2, 6), [])
  })

  test('빈 목록은 실패', () => {
    assert.deepEqual(gridProblems([], 2, 10), ['no keyframes'])
  })

  test('중간 칸이 통째로 빠지면(4초 간격) 실패', () => {
    assert.ok(gridProblems([0, 4, 8], 2, 10).length > 0)
    assert.ok(gridProblems([0, 4, 8], 2).length > 0) // 길이를 몰라도 칸 수로 잡는다
  })

  test('격자 밖 키프레임이 끼면 실패', () => {
    assert.ok(gridProblems([0, 2, 3, 4, 6, 8], 2, 10).length > 0)
  })

  test('끝부분이 빠지면 실패', () => {
    assert.ok(gridProblems([0, 2, 4], 2, 10).length > 0)
  })
})

test('실제 픽스처 네 벌: check-ladder가 0으로 끝난다', { skip: !LADDERS.every(existsSync) && 'pnpm fixtures 전', timeout: 120_000 }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [join(ROOT, 'fixtures', 'check-ladder.mjs'), ...LADDERS])
  assert.equal(stdout.match(/^ok /gm)?.length, 4, stdout)
})
