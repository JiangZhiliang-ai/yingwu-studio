import { dirname, join } from 'node:path'
import { readFile, writeFile, rm, rename } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { typeset, encode } from './common.mjs'
import { run } from './ffmpeg.mjs'

const producer = '映物创作工作台'
function payload(id) {
  return JSON.stringify({
    AIGC: {
      Label: '1',
      ContentProducer: producer,
      ProduceID: id,
      ReservedCode1: '',
      ContentPropagator: producer,
      PropagateID: id,
      ReservedCode2: '',
    },
  })
}
async function badge(width, height, sample = false) {
  const unit = Math.max(12, Math.round(Math.min(width, height) * 0.03))
  const title = sample ? '示例素材 · AI 合成' : 'AI 生成合成'
  const { data, info } = await typeset(title, {
    color: '#ffffff',
    bold: true,
    size: unit,
    width: Math.round(width * 0.43),
    height: unit + 2,
  })
  const w = info.width + unit,
    h = info.height + Math.ceil(unit * 0.6)
  const box = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      w +
      '" height="' +
      h +
      '"><rect width="100%" height="100%" rx="' +
      Math.round(unit * 0.3) +
      '" fill="#101319" fill-opacity=".78"/></svg>'
  )
  return sharp(box)
    .composite([{ input: data, gravity: 'center' }])
    .png()
    .toBuffer()
}
// Only write disposable staging files. Keep the source image and render cache untouched.
export async function labelImage(file, { source = file, sample = false, visible = true } = {}) {
  const raw = await readFile(source)
  const id = createHash('sha256')
    .update(sample ? 'sample' : 'render')
    .update(raw)
    .digest('hex')
  const xmp =
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:studio="urn:yingwu:metadata:1.0/"><studio:AIGC>' +
    payload(id) +
    '</studio:AIGC></rdf:Description></rdf:RDF></x:xmpmeta>'
  const img = sharp(raw)
  const { width, height } = await img.metadata()
  const pad = Math.round(Math.min(width, height) * 0.014)
  if (visible) img.composite([{ input: await badge(width, height, sample), left: pad, top: pad }])
  if (/\.jpe?g$/i.test(file)) img.jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
  else img.png(encode)
  await img.withXmp(xmp).toFile(file)
  return id
}
export async function labelVideo(file, width, height, signal, sample = false) {
  const dir = dirname(file),
    id = randomUUID()
  const overlay = join(dir, id + '.png'),
    result = join(dir, id + '.mp4')
  const pad = Math.round(Math.min(width, height) * 0.014)
  try {
    await writeFile(overlay, await badge(width, height, sample))
    await run(
      [
        '-i',
        file,
        '-i',
        overlay,
        '-filter_complex',
        '[0:v:0]setpts=PTS-STARTPTS[base];[base][1:v:0]overlay=' + pad + ':' + pad + '[marked]',
        '-map',
        '[marked]',
        '-map',
        '0:a?',
        '-fps_mode',
        'passthrough',
        '-c:v',
        'libx264',
        '-crf',
        '16',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart+use_metadata_tags',
        '-metadata',
        'AIGC=' + payload(id),
        result,
      ],
      dir,
      signal
    )
    await rename(result, file)
    return id
  } finally {
    await Promise.all([overlay, result].map((path) => rm(path, { force: true })))
  }
}
