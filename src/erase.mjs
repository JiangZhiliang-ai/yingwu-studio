import sharp from 'sharp'
import { check } from './domain.mjs'

// Only numeric normalized strokes cross the bridge. Decode and mask the saved
// subject on the server, never accept arbitrary paths or replacement pixels.
export async function eraseSubject(input, output, strokes) {
  check(
    Array.isArray(strokes) && strokes.length > 0 && strokes.length <= 200,
    '请先涂抹要擦除的区域，每次最多保存 200 笔'
  )
  const image = sharp(input, { limitInputPixels: 64e6 })
  const { width, height } = await image.metadata()
  const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1
  let points = 0
  const shapes = strokes.map((s) => {
    check(
      s &&
        unit(s.size) &&
        s.size > 0 &&
        s.size <= 0.5 &&
        Array.isArray(s.points) &&
        s.points.length &&
        (points += s.points.length) <= 25000,
      '笔迹过长或无效，请分次保存'
    )
    const list = s.points.map((p) => {
      check(Array.isArray(p) && p.length === 2 && p.every(unit), '擦除坐标无效')
      return [p[0] * width, p[1] * height].join(',')
    })
    const diameter = s.size * Math.min(width, height)
    return (
      '<polyline fill="none" stroke="black" stroke-linejoin="round" stroke-linecap="round" stroke-width="' +
      diameter +
      '" points="' +
      [...list, list.at(-1)].join(' ') +
      '"/>'
    )
  })
  const mask = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '">' +
      shapes.join('') +
      '</svg>'
  )
  const data = await image
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-out' }])
    .png()
    .toBuffer()
  check((await sharp(data).stats()).channels.at(-1).max > 0, '主体已全部擦空，请撤回重试')
  await sharp(data).png().toFile(output)
}
