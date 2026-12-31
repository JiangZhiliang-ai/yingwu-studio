const models = { text: 'agnes-2.5-flash', image: 'agnes-image-2.1-flash', video: 'agnes-video-2.5-flash' }
const done = ['completed', 'succeeded', 'success']
const failed = ['failed', 'error', 'cancelled', 'canceled', 'expired']

// Submissions may be billed, so no request is ever repeated automatically.
export class AgnesClient {
  constructor({ baseUrl, apiKey, signal }) {
    Object.assign(this, { baseUrl, apiKey, signal })
  }
  async request(path, body) {
    const timeout = AbortSignal.timeout(180000)
    const response = await fetch(new URL(path, this.baseUrl + '/').href, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + this.apiKey, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout,
    })
    const data = await response.json().catch(() => null)
    if (response.ok && data) return data
    const reason = String(data?.error?.message || data?.message || '返回内容无法读取')
    throw new Error(`Agnes ${response.status} · ${reason.replaceAll(this.apiKey, '***').slice(0, 200)}`)
  }
  async text(prompt, { temperature = 0.2, maxTokens = 1000 } = {}) {
    const data = await this.request('chat/completions', {
      model: models.text,
      messages: [{ role: 'user', content: prompt }],
      temperature,
      max_tokens: maxTokens,
    })
    return data.choices?.[0]?.message?.content ?? ''
  }
  async image(prompt, { ratio, images }) {
    const data = await this.request('images/generations', {
      model: models.image,
      prompt,
      size: '2K',
      ratio,
      extra_body: { response_format: 'url', image: images },
    })
    return data.data?.[0]?.url
  }
  async startVideo(prompt, { firstFrame, lastFrame, ratio, seconds }) {
    const data = await this.request('videos', {
      model: models.video,
      prompt,
      mode: 'keyframe',
      seconds: String(seconds),
      size: '720P',
      aspect_ratio: ratio,
      n: 1,
      first_frame: firstFrame,
      last_frame: lastFrame,
    })
    return { ...this.state(data), id: data.video_id || data.id || data.task_id }
  }
  async video(id) {
    const query = new URLSearchParams({ video_id: id, model_name: models.video })
    return this.state(await this.request('/agnesapi?' + query))
  }
  state({ status, progress, url, video_url }) {
    return {
      status: done.includes(status) ? 'success' : failed.includes(status) ? 'failed' : 'running',
      progress: Math.min(100, Math.max(0, parseFloat(progress) || 0)),
      url: url || video_url,
    }
  }
}
