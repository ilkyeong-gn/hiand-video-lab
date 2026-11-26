#!/usr/bin/env bash
# L1 be-stub. HLS 사다리를 만든다(CONTRACT.md 3절 구조) — BE 인코딩 대역.
#   media/<src>/ladder-<4|2>/<fmp4|ts>/ master.m3u8, master-subs.m3u8, master-<h>p.m3u8, <h>p/, subs/<lang>/
#   media/subtitles/<lang>.vtt  (fixtures/subtitles/ 복사)
# 렌디션 4개를 한 번만 인코딩하고(media/_work/<src>/<h>p.mp4) 네 벌을 -c copy로 다시 싼다.
# 그래서 모든 벌·렌디션의 키프레임 시각이 같다. 순서는 ladder-4/fmp4가 먼저다.
# 인코딩 규칙: GOP 2초 고정(-g·-keyint_min 60 @30fps), 장면 전환 키프레임 끔, CBR(nal-hrd=cbr), 세그먼트 6초.
# B 프레임은 끈다(-bf 0): PTS=DTS라 hls.js(편집 목록 무시)와 AVPlayer가 같은 시각을 본다.
# 사용: bash fixtures/make-ladder.sh [src=pattern]   (FORCE=1이면 렌디션도 다시 인코딩)
set -euo pipefail
cd "$(dirname "$0")/.."

SRC=${1:-pattern}
SOURCE=media/_sources/$SRC.mp4
WORK=media/_work/$SRC
[[ -f $SOURCE ]] || { echo "missing $SOURCE — run fixtures/make-sources.sh first" >&2; exit 1; }

NAMES=(1080p 720p 480p 360p)
SIZES=(1920:1080 1280:720 854:480 640:360)
KBPS=(6000 3000 1200 700)
COLORS=(red lime blue yellow) # CONTRACT.md 3절 렌디션 색

# ── 1. 렌디션 인코딩 (한 번) ────────────────────────────────────────────────
fresh=1
for n in "${NAMES[@]}"; do
  if [[ ! $WORK/$n.mp4 -nt $SOURCE ]]; then fresh=0; fi
done
if [[ ${FORCE:-0} == 1 || $fresh == 0 ]]; then
  mkdir -p "$WORK"
  filter="[0:v]split=4[s0][s1][s2][s3]"
  outputs=()
  for i in 0 1 2 3; do
    filter+=";[s$i]scale=${SIZES[$i]},drawbox=x=0:y=0:w=iw/6:h=ih/6:color=${COLORS[$i]}@1:t=fill[v$i]"
    k=${KBPS[$i]}
    outputs+=(-map "[v$i]" -map 0:a
      -c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p
      -g 60 -keyint_min 60 -sc_threshold 0 -bf 0 -x264-params nal-hrd=cbr:force-cfr=1
      -b:v "${k}k" -minrate "${k}k" -maxrate "${k}k" -bufsize "$((k * 2))k"
      -c:a aac -b:a 128k -ac 2 -ar 48000
      "$WORK/.${NAMES[$i]}.tmp.mp4")
  done
  echo "encode $SRC renditions → $WORK"
  ffmpeg -hide_banner -loglevel error -y -i "$SOURCE" -filter_complex "$filter" "${outputs[@]}"
  for n in "${NAMES[@]}"; do mv "$WORK/.$n.tmp.mp4" "$WORK/$n.mp4"; done
else
  echo "reuse $WORK/*.mp4 (FORCE=1 to re-encode)"
fi

# ── 2. 싸기: ladder × segments ──────────────────────────────────────────────
package() { # $1 ladder(4|2) $2 fmp4|ts
  local ladder=$1 fmt=$2 count=$1
  local out=media/$SRC/ladder-$ladder/$fmt
  local inputs=() maps=() vsm=() ext=ts typeargs=()
  for ((i = 0; i < count; i++)); do
    inputs+=(-i "$WORK/${NAMES[$i]}.mp4")
    maps+=(-map "$i:v:0" -map "$i:a:0")
    vsm+=("v:$i,a:$i,name:${NAMES[$i]}")
  done
  if [[ $fmt == fmp4 ]]; then
    ext=m4s
    typeargs=(-hls_segment_type fmp4 -hls_fmp4_init_filename init.mp4)
  else
    typeargs=(-hls_segment_type mpegts)
  fi
  rm -rf "$out"
  mkdir -p "$out"
  echo "package $out"
  ffmpeg -hide_banner -loglevel error -y "${inputs[@]}" "${maps[@]}" -c copy \
    -f hls -hls_time 6 -hls_playlist_type vod -hls_flags independent_segments "${typeargs[@]}" \
    -master_pl_name master.m3u8 -var_stream_map "${vsm[*]}" \
    -hls_segment_filename "$out/%v/seg_%03d.$ext" "$out/%v/index.m3u8"
  node fixtures/write-playlists.mjs "$out" fixtures/subtitles
}

mkdir -p media/subtitles
cp fixtures/subtitles/*.vtt media/subtitles/

package 4 fmp4
package 4 ts
package 2 fmp4
package 2 ts

# ── 3. 확인: 렌디션 사이 키프레임 시각 (ffprobe) ─────────────────────────────
node fixtures/check-ladder.mjs media/"$SRC"/ladder-{4,2}/{fmp4,ts}
echo "ladder → media/$SRC"
