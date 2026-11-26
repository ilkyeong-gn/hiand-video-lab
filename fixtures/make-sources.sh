#!/usr/bin/env bash
# L1 be-stub. 측정용 원본 영상을 만든다 → media/_sources/pattern.mp4 (3분)
# - testsrc 1920x1080 30fps (시간은 testsrc가 그리는 타임스탬프를 쓴다. 이 ffmpeg에는 drawtext가 없다)
# - 1초마다 100ms 1kHz 비프, 5초마다 0.1초(3프레임) 흰 화면 — 녹화로 A/V 싱크와 끊김을 본다
# Tears of Steel(tos)은 P1이다(네트워크 다운로드 금지라 지금은 만들지 않는다).
set -euo pipefail
cd "$(dirname "$0")/.."

OUT_DIR=media/_sources
DUR=${PATTERN_DURATION:-180}
FPS=30
RATE=48000
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/pattern.mp4"
TMP="$OUT_DIR/.pattern.tmp.mp4"

# n은 프레임·샘플 번호라 t의 부동소수 오차 없이 정확히 3프레임·4800샘플이 된다.
FLASH="drawbox=x=0:y=0:w=iw:h=ih:color=white@1:t=fill:enable='lt(mod(n\,$((FPS * 5)))\,3)'"
BEEP="0.5*sin(2*PI*1000*t)*lt(mod(n\,$RATE)\,$((RATE / 10)))"

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc=size=1920x1080:rate=$FPS:duration=$DUR" \
  -f lavfi -i "aevalsrc=exprs=$BEEP|$BEEP:sample_rate=$RATE:duration=$DUR" \
  -vf "$FLASH" \
  -c:v libx264 -preset veryfast -crf 12 -pix_fmt yuv420p -g $((FPS * 2)) -bf 0 \
  -c:a aac -b:a 192k \
  -t "$DUR" -movflags +faststart "$TMP"
mv "$TMP" "$OUT"

echo "source → $OUT ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT")s)"
