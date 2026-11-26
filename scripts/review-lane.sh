#!/usr/bin/env bash
# 감독자 소유. 레인 하나를 agy(Antigravity CLI)로 독립 리뷰한다. 코드는 고치지 않는다.
# 사용: bash scripts/review-lane.sh <lane> <worktree> <base> <head>
#   예: bash scripts/review-lane.sh be-stub ~/.herdr/worktrees/hiand-video-lab/lane-be-stub main lane/be-stub
# - diff는 이 스크립트가 파일로 뽑아 준다. agy는 비대화형(-p)에서 셸 명령이 자동 거부되므로 파일만 읽게 한다.
# - agy는 plan 모드 + --sandbox로 읽기 전용이다. 모델은 agy 기본 설정(~/.gemini/antigravity-cli/settings.json)을 쓴다.
# - 결과: ~/.herdr/worktrees/hiand-video-lab/_reviews/<lane>.review.md (마지막 줄 REVIEW DONE)
# - hc 터미널로 띄우면 OSC 7501로 사이드바에 working/done/error를 보인다. 성공 여부는 결과 파일로 판단한다.
set -euo pipefail

LANE=${1:?lane}
WT=$(cd "${2:?worktree}" && pwd)
BASE=${3:?base}
HEAD=${4:?head}
RD="$HOME/.herdr/worktrees/hiand-video-lab/_reviews"
mkdir -p "$RD"
DIFF="$RD/$LANE.diff"
OUT="$RD/$LANE.review.md"

osc() { printf '\e]7501;state=%s:app=agy-review:title=%s\e\\' "$1" "rv-$LANE"; }
trap 'osc error' ERR
trap 'printf "\e]7501;state=clear\e\\"; exit 130' INT TERM
osc working

git -C "$WT" diff --stat "$BASE...$HEAD" > "$DIFF"
echo >> "$DIFF"
git -C "$WT" diff "$BASE...$HEAD" >> "$DIFF"

CONTRACT=CONTRACT.md
[[ -f "$WT/$CONTRACT" ]] || CONTRACT=video-lab/CONTRACT.md
DESIGN=docs/demo-design.md
[[ -f "$WT/$DESIGN" ]] || DESIGN=video-lab/demo-design.md

read -r -d '' PROMPT <<EOF || true
너는 HIAND-1518 video-lab 데모의 레인 "$LANE"을 독립적으로 리뷰한다. 읽기만 하고, 파일을 고치거나 셸 명령을 쓰지 않는다.
1. 먼저 $CONTRACT 와 $DESIGN(4·5·6절)을 읽는다.
2. 리뷰 범위는 $DIFF 의 변경이다(맨 위는 --stat). 목록·검색 도구가 없으니, 더 볼 파일은 --stat과 diff에 나온 경로로 read_file 한다(작업 폴더: $WT).
3. 이 순서로 찾는다:
   (1) 실험 결과를 틀리게 만드는 실수 — 측정 시각, 화질 판정, 자막 어긋남 계산, 대역폭 제한, 요청 로그, 비콘
   (2) 계약 위반 — 경로, 타입, 소유 폴더, 포트, 메시지 형식
   (3) 버그와 빠진 예외 처리
   스타일 지적은 하지 않는다.
4. 찾은 것마다 한 줄: 심각도(높음/중간/낮음) | file:line | 무엇이 틀렸나 | 어떤 실험 결과가 어떻게 틀어지나. 없으면 "지적 없음".
5. 마지막 줄에 REVIEW DONE.
EOF

cd "$WT"
# 비대화형 agy는 작업 폴더 밖 read_file을 자동 거부한다. 읽기만 허용한다(셸·쓰기는 계속 막힘).
agy --mode plan --sandbox --add-dir "$RD" --print-timeout 0s \
  --settings '{"permissions":{"allow":["read_file(*)"]}}' \
  -p "$PROMPT" | tee "$OUT"

if tail -n 3 "$OUT" | grep -q 'REVIEW DONE'; then osc done; else osc error; exit 2; fi
