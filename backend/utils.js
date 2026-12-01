const crypto = require('crypto')

// 生成服务器本地时区的无时区后缀时间戳（与数据库中既存格式一致）
// d 可选：传入 Date 用于生成历史/未来时间点的本地时间戳（如清理 cutoff、锁定到期时间）
function localNow(d = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, '0')
  const yyyy = d.getFullYear()
  const mm = pad(d.getMonth() + 1)
  const dd = pad(d.getDate())
  const hh = pad(d.getHours())
  const mi = pad(d.getMinutes())
  const ss = pad(d.getSeconds())
  const ms = pad(d.getMilliseconds(), 3)
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}.${ms}`
}

function safeParse(val) {
  if (Buffer.isBuffer(val)) { try { return JSON.parse(val.toString('utf-8')); } catch { return val.toString('utf-8'); } }
  if (typeof val === 'string') { try { return JSON.parse(val); } catch { return val; } }
  return val
}

function md5(str) {
  return crypto.createHash('md5').update(str).digest('hex')
}

function sendError(res, err, context = '') {
  const msg = err.message || '未知错误'
  console.error(`[Error] ${context}: ${msg}`)
  if (err.status && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: msg })
  }
  res.status(500).json({ error: '服务器内部错误' })
}

// 从文本中提取图片 URL
// 1. 带图片扩展名的 URL
// 2. 已知图片 CDN 无扩展名 URL（如 chaoxing、edu.cn 等）
const IMAGE_URL_RE = /https?:\/\/[^\s"'<>]+\.(?:jpg|jpeg|png|gif|webp|bmp)(?:\?[^\s"'<>]*)?|https?:\/\/p\.ananas\.chaoxing\.com\/[^\s"'<>]+/gi

function extractImageUrls(text) {
  if (!text || typeof text !== 'string') return []
  return text.match(IMAGE_URL_RE) || []
}

// 去掉文本中的图片 URL
function stripImageUrls(text) {
  if (!text || typeof text !== 'string') return text
  return text.replace(IMAGE_URL_RE, '').replace(/\s{2,}/g, ' ').trim()
}

// 构建支持图片的 user message content
// 有图片时返回数组格式（Vision API），无图片时返回纯字符串
function buildUserContent(text, imageUrls) {
  if (!imageUrls || imageUrls.length === 0) return text
  const parts = [{ type: 'text', text }]
  for (const url of imageUrls) {
    parts.push({ type: 'image_url', image_url: { url } })
  }
  return parts
}

// 图片防盗链：部分图床（如超星 cldisk）校验 Referer 白名单，按域名匹配伪装来源
const IMAGE_REFERER_MAP = [
  { match: /cldisk\.com|chaoxing\.com|xueyitong/, referer: 'https://mooc1.chaoxing.com/' },
];

function pickReferer(url) {
  const hit = IMAGE_REFERER_MAP.find(r => r.match.test(url));
  return hit ? hit.referer : undefined;
}

// 统一 AI 调用日志写入：第三方答题兜底、题目解析（非流式/流式）共用
// payload: { scene, caller, user_id, provider, model, raw_response, reasoning, answer, result, content, type, cost_ms }
function logAiCall(db, payload) {
  try {
    db.prepare(`INSERT INTO ai_call_logs
      (scene, caller, user_id, provider, model, raw_response, reasoning, answer, result, content, type, cost_ms, created_at)
      VALUES (@scene, @caller, @user_id, @provider, @model, @raw_response, @reasoning, @answer, @result, @content, @type, @cost_ms, @created_at)`)
      .run({
        scene: payload.scene || 'unknown',
        caller: payload.caller || '未知',
        user_id: payload.user_id ?? null,
        provider: payload.provider ?? null,
        model: payload.model ?? null,
        raw_response: payload.raw_response ?? null,
        reasoning: payload.reasoning ?? null,
        answer: payload.answer ?? null,
        result: payload.result || 'unknown',
        content: payload.content ?? null,
        type: payload.type ?? null,
        cost_ms: payload.cost_ms ?? null,
        created_at: localNow(),
      });
  } catch (e) {
    console.error('[ai-log] 写入调用日志失败:', e.message);
  }
}

module.exports = { localNow, safeParse, md5, sendError, extractImageUrls, stripImageUrls, buildUserContent, pickReferer, logAiCall }
