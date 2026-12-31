// Remove the pale rim that a white-background photo leaves around a cutout.
// The outermost soft pixels still hold the old backdrop colour, so they take
// their colour from the nearest solid product pixel and a tighter opacity.
// Wide soft areas (fur, thin glass) have no solid pixel nearby and stay as is.
const outside = 16, solid = 235, low = 96

export function cleanEdge(data, width, height) {
  const reach = Math.max(3, Math.round(Math.max(width, height) / 180))
  const size = width * height
  const band = new Uint8Array(size)
  const near = (i, visit) => {
    const x = i % width
    if (x) visit(i - 1)
    if (x < width - 1) visit(i + 1)
    if (i >= width) visit(i - width)
    if (i < size - width) visit(i + width)
  }
  let front = []
  for (let i = 0; i < size; i++) {
    if (data[i * 4 + 3] >= outside) continue
    near(i, (n) => {
      if (!band[n] && data[n * 4 + 3] >= outside && data[n * 4 + 3] < solid) {
        band[n] = 1
        front.push(n)
      }
    })
  }
  const edge = front.slice()
  for (let step = 1; step < reach && front.length; step++) {
    const next = []
    for (const i of front)
      near(i, (n) => {
        if (!band[n] && data[n * 4 + 3] >= outside && data[n * 4 + 3] < solid) {
          band[n] = 1
          next.push(n)
          edge.push(n)
        }
      })
    front = next
  }
  const out = Buffer.from(data)
  let open = edge
  for (let step = 0; step < reach && open.length; step++) {
    const rest = [], done = []
    for (const i of open) {
      let r = 0, g = 0, b = 0, count = 0
      near(i, (n) => {
        if (band[n] === 1 || data[n * 4 + 3] < outside) return
        r += out[n * 4]
        g += out[n * 4 + 1]
        b += out[n * 4 + 2]
        count++
      })
      if (!count) rest.push(i)
      else done.push([i, r / count, g / count, b / count])
    }
    for (const [i, r, g, b] of done) {
      out[i * 4] = r
      out[i * 4 + 1] = g
      out[i * 4 + 2] = b
      out[i * 4 + 3] = Math.max(0, Math.min(255, ((data[i * 4 + 3] - low) * 255) / (solid - low)))
      band[i] = 2
    }
    open = rest
  }
  return out
}
