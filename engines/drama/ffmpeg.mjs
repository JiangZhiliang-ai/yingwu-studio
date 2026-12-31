import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { executable, run } from '../../media/ffmpeg.mjs'
const exec = promisify(execFile)

// Every shot is encoded once with identical settings, so the joined picture can be
// copied without another generation. Shot audio stays lossless until the final file.
export class ShotEncoder {
  constructor({ signal, mute = false } = {}) {
    this.signal = signal
    this.mute = mute
  }
  run(args) {
    return run(['-y', ...args], undefined, this.signal)
  }
  async probe(file) {
    const { stdout } = await exec(
      executable('ffprobe'),
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type,width,height,r_frame_rate',
        '-of',
        'json',
        file,
      ],
      { signal: this.signal, timeout: 30000 }
    )
    const { format, streams } = JSON.parse(stdout)
    const picture = streams.find((s) => s.codec_type === 'video')
    const [frames, base] = (picture?.r_frame_rate || '0/1').split('/').map(Number)
    return {
      width: picture?.width,
      height: picture?.height,
      fps: frames / base,
      duration: Number(format.duration),
      hasAudio: streams.some((s) => s.codec_type === 'audio'),
    }
  }
  // Picture length decides the shot length. Narration is padded with silence to match.
  async normalizeSegment({ video, narration, targetW, targetH, fps, out }) {
    const size = targetW + ':' + targetH
    const { duration } = await this.probe(video)
    const sound = narration ? ['-i', narration] : ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo']
    await this.run([
      '-i',
      video,
      ...(this.mute ? [] : sound),
      '-map',
      '0:v:0',
      '-vf',
      `scale=${size}:force_original_aspect_ratio=decrease,pad=${size}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p`,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '16',
      '-threads',
      '4',
      ...(this.mute ? ['-an'] : ['-map', '1:a:0', '-af', 'apad', '-ar', '44100', '-ac', '2', '-c:a', 'alac']),
      '-t',
      String(duration),
      out,
    ])
  }
  extractFirstFrame(video, image) {
    return this.run(['-i', video, '-frames:v', '1', '-q:v', '2', image])
  }
  // Overwrite one picture until the stream ends, leaving the true final frame.
  extractLastFrame(video, image) {
    return this.run(['-sseof', '-0.5', '-i', video, '-an', '-update', '1', '-q:v', '2', image])
  }
  async concatSegments(files, out) {
    const list = out + '.txt'
    await writeFile(list, files.map((f) => "file '" + f.replaceAll("'", "'\\''") + "'\n").join(''))
    const audio = this.mute ? ['-an'] : ['-c:a', 'aac', '-b:a', '160k']
    await this.run([
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      list,
      '-c:v',
      'copy',
      ...audio,
      '-movflags',
      '+faststart',
      out,
    ])
  }
}
