#!/usr/bin/env bash
# 감독자 소유. L2·L3가 L1(fixtures) 머지 전까지 시험에 쓰는 12초짜리 씨앗 미디어.
# 경로 규칙은 CONTRACT.md 3절과 같다. 실제 실험용 미디어는 L1의 fixtures/가 만든다.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=.seed-media
DUR=12
rm -rf "$OUT"
LADDER="$OUT/pattern/ladder-4/fmp4"
mkdir -p "$LADDER" "$OUT/subtitles"

# 이 ffmpeg 빌드에는 drawtext가 없다. 화질은 왼쪽 위 색 상자로 구분한다(CONTRACT.md 3절 색 규칙).
# 시간은 testsrc 패턴에 들어 있는 타임스탬프를 쓴다.
marker() { # $1 색
  echo "drawbox=x=0:y=0:w=iw/6:h=ih/6:color=$1@1:t=fill"
}

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc=size=1920x1080:rate=30" \
  -f lavfi -i "sine=frequency=1000:sample_rate=48000" \
  -t "$DUR" \
  -filter_complex "[0:v]split=4[a][b][c][d];\
[a]scale=1920:1080,$(marker red)[v0];\
[b]scale=1280:720,$(marker lime)[v1];\
[c]scale=854:480,$(marker blue)[v2];\
[d]scale=640:360,$(marker yellow)[v3]" \
  -map "[v0]" -map "[v1]" -map "[v2]" -map "[v3]" -map 1:a -map 1:a -map 1:a -map 1:a \
  -c:v libx264 -preset veryfast -profile:v main -pix_fmt yuv420p \
  -g 60 -keyint_min 60 -sc_threshold 0 -x264-params nal-hrd=cbr:force-cfr=1 \
  -b:v:0 6000k -minrate:v:0 6000k -maxrate:v:0 6000k -bufsize:v:0 12000k \
  -b:v:1 3000k -minrate:v:1 3000k -maxrate:v:1 3000k -bufsize:v:1 6000k \
  -b:v:2 1200k -minrate:v:2 1200k -maxrate:v:2 1200k -bufsize:v:2 2400k \
  -b:v:3 700k -minrate:v:3 700k -maxrate:v:3 700k -bufsize:v:3 1400k \
  -c:a aac -b:a 128k -ac 2 \
  -f hls -hls_time 6 -hls_playlist_type vod -hls_segment_type fmp4 \
  -hls_flags independent_segments -hls_fmp4_init_filename init.mp4 \
  -master_pl_name master.m3u8 \
  -var_stream_map "v:0,a:0,name:1080p v:1,a:1,name:720p v:2,a:2,name:480p v:3,a:3,name:360p" \
  -hls_segment_filename "$LADDER/%v/seg_%03d.m4s" \
  "$LADDER/%v/index.m3u8"

# swap 엔진용 화질별 단일 재생목록
awk -v dir="$LADDER" '
  /^#EXT-X-STREAM-INF/ { inf=$0; next }
  inf != "" && !/^#/ {
    split($0, p, "/"); name=p[1]
    f = dir "/master-" name ".m3u8"
    print "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n" inf "\n" $0 > f
    close(f); inf=""
  }' "$LADDER/master.m3u8"

# 자막: 2초마다 큐, 문장에 예정 시각을 적는다(녹화로 어긋남을 재기 위해)
for lang in ko en; do
  f="$OUT/subtitles/$lang.vtt"
  echo "WEBVTT" > "$f"
  for ((s = 0; s < DUR; s += 2)); do
    printf '\nc%02d\n00:00:%02d.000 --> 00:00:%02d.800\n[%02d.0] %s %d\n' \
      "$s" "$s" "$((s + 1))" "$s" "$([[ $lang == ko ]] && echo 자막 || echo cue)" "$s" >> "$f"
  done
done

echo "seed media → $OUT"
find "$OUT" -name '*.m3u8' | sort
