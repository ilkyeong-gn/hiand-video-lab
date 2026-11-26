import { describe, expect, it } from 'vitest'
import { SEED_MASTER } from './fake-video.ts'
import { parseMasterPlaylist } from './playlist.ts'

describe('parseMasterPlaylist', () => {
  it('높이·BANDWIDTH(AVERAGE-BANDWIDTH가 아니라)·경로를 읽는다', () => {
    expect(parseMasterPlaylist(SEED_MASTER)).toEqual([
      { height: 1080, bitrate: 6135114, uri: '1080p/index.m3u8' },
      { height: 720, bitrate: 3135110, uri: '720p/index.m3u8' },
      { height: 480, bitrate: 1335102, uri: '480p/index.m3u8' },
      { height: 360, bitrate: 834901, uri: '360p/index.m3u8' },
    ])
  })

  it('CRLF와 계약 밖 높이를 견딘다', () => {
    const text = '#EXTM3U\r\n#EXT-X-STREAM-INF:BANDWIDTH=100,RESOLUTION=100x240\r\na.m3u8\r\n#EXT-X-STREAM-INF:BANDWIDTH=200,RESOLUTION=1280x720\r\nb.m3u8\r\n'
    expect(parseMasterPlaylist(text)).toEqual([{ height: 720, bitrate: 200, uri: 'b.m3u8' }])
  })
})
