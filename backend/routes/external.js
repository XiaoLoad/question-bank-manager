const express = require('express');
const crypto = require('crypto');
const {
  normalizeType,
  isFillType,
  isShortType,
  normalizeContent,
  normalizeFillContent,
  extractBlankIds,
  splitFillAnswerFallback,
  validFillAnswers,
  normalizeAnswers,
  normalizeOptions,
} = require('../external/normalize');
const yatoriAdapter = require('../external/adapters/yatori');
const ocsAdapter = require('../external/adapters/ocs');

// Simple semaphore for AI concurrency control
class Semaphore {
  constructor(max) {
    this._max = max;
    this._current = 0;
    this._queue = [];
  }
  acquire() {
    return new Promise((resolve) => {
      if (this._current < this._max) {
        this._current++;
        resolve();
      } else {
        this._queue.push(resolve);
      }
    });
  }
  release() {
    if (this._queue.length > 0) {
      const next = this._queue.shift();
      next();
    } else {
      this._current--;
    }
  }
  get current() { return this._current; }
  get waiting() { return this._queue.length; }
}

module.exports = function (getDb, { md5, safeParse, sendError, localNow, extractImageUrls, stripImageUrls, buildUserContent, logAiCall }) {
  const router = express.Router();

  // CORS middleware for all external routes (OCS/yatori cross-origin requests)
  router.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, X-API-Key');
    res.header('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // In-memory stats (persisted to external_config on shutdown, reset daily)
  const stats = {
    yatori: { total: 0, local: 0, ai: 0, notFound: 0, today: '' },
    ocs: { total: 0, local: 0, ai: 0, notFound: 0, today: '' },
  };

  let aiSemaphore = new Semaphore(5);

  // ========== Helpers ==========

  function getExternalConfig(db) {
    try {
      const rows = db.prepare("SELECT key, value FROM external_config").all();
      const cfg = {};
      for (const r of rows) {
        try { cfg[r.key] = JSON.parse(r.value); } catch { cfg[r.key] = r.value; }
      }
      let apiKey = cfg.external_api_key || '';
      // 兼容旧库升级：密钥缺失时自动生成并落库（db-init 只对全新库播种）
      if (!apiKey) {
        apiKey = crypto.randomBytes(16).toString('hex');
        try { setExternalConfig(db, 'external_api_key', apiKey); } catch {}
      }
      return {
        yatori_enabled: cfg.yatori_enabled !== undefined ? cfg.yatori_enabled : true,
        ocs_enabled: cfg.ocs_enabled !== undefined ? cfg.ocs_enabled : true,
        external_enabled: cfg.external_enabled !== undefined ? cfg.external_enabled : true,
        external_api_key: apiKey,
        max_concurrent_ai: cfg.max_concurrent_ai || 5,
        ai_timeout: cfg.ai_timeout || 30,
        auto_save: cfg.auto_save !== undefined ? cfg.auto_save : true,
      };
    } catch {
      return { yatori_enabled: true, ocs_enabled: true, external_enabled: true, external_api_key: '', max_concurrent_ai: 5, ai_timeout: 30, auto_save: true };
    }
  }

  function setExternalConfig(db, key, value) {
    const now = localNow();
    db.prepare(`
      INSERT INTO external_config (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(key, JSON.stringify(value), now);
  }

  // 统一写入 AI 调用日志（第三方答题场景）
  // aiMeta: { raw_response, reasoning, provider, model }，仅 AI 兜底时有值
  function logQuery(db, source, content, type, result, answer, costMs, aiMeta = {}) {
    const scene = source === 'yatori' ? 'external_yatori'
      : source === 'ocs' ? 'external_ocs' : `external_${source || 'unknown'}`;
    const caller = source === 'yatori' ? 'Yatori'
      : source === 'ocs' ? 'OCS' : (source || '未知');
    logAiCall(db, {
      scene,
      caller,
      result,
      content: content || '',
      type: type || '',
      answer: JSON.stringify(Array.isArray(answer) ? answer : (answer ? [answer] : [])),
      cost_ms: costMs,
      provider: aiMeta.provider ?? null,
      model: aiMeta.model ?? null,
      raw_response: aiMeta.raw_response ?? null,
      reasoning: aiMeta.reasoning ?? null,
    });
  }

  // Search local DB: fuzzy match by content + type
  function findInLocalDB(db, rawContent, type) {
    if (!rawContent || rawContent.trim().length === 0) return null;
    const content = normalizeContent(rawContent);

    // Normalize type
    const normalizedType = normalizeType(type) || null;

    // Strategy 1: Exact content match (try normalized first)
    let row;
    if (normalizedType) {
      row = db.prepare(
        'SELECT * FROM data_questions WHERE content = ? AND type = ? AND deleted_at IS NULL LIMIT 1'
      ).get(content, normalizedType);
    } else {
      row = db.prepare(
        'SELECT * FROM data_questions WHERE content = ? AND deleted_at IS NULL LIMIT 1'
      ).get(content);
    }
    if (row) return row;

    // Strategy 1b: Try original content (in case normalization changed something)
    if (content !== rawContent.trim()) {
      if (normalizedType) {
        row = db.prepare(
          'SELECT * FROM data_questions WHERE content = ? AND type = ? AND deleted_at IS NULL LIMIT 1'
        ).get(rawContent.trim(), normalizedType);
      } else {
        row = db.prepare(
          'SELECT * FROM data_questions WHERE content = ? AND deleted_at IS NULL LIMIT 1'
        ).get(rawContent.trim());
      }
      if (row) return row;
    }

    // Strategy 2: MD5 match
    const hash = md5((normalizedType || '') + content);
    row = db.prepare(
      'SELECT * FROM data_questions WHERE md5 = ? AND deleted_at IS NULL LIMIT 1'
    ).get(hash);
    if (row) return row;

    // Strategy 3: LIKE fuzzy match with normalized content
    if (content.length >= 5) {
      const escaped = content.replace(/[%_]/g, '\\$&');
      if (normalizedType) {
        row = db.prepare(
          "SELECT * FROM data_questions WHERE content LIKE ? ESCAPE '\\' AND type = ? AND deleted_at IS NULL LIMIT 1"
        ).get(`%${escaped}%`, normalizedType);
      } else {
        row = db.prepare(
          "SELECT * FROM data_questions WHERE content LIKE ? ESCAPE '\\' AND deleted_at IS NULL LIMIT 1"
        ).get(`%${escaped}%`);
      }
    }

    // Strategy 4: Strip trailing whitespace in parens and retry LIKE
    // Handles cases like "question( )" vs "question(        )"
    if (!row && content.length >= 5) {
      const stripped = content.replace(/\(\s*\)/g, '( )').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
      if (stripped !== content) {
        const escaped = stripped.replace(/[%_]/g, '\\$&');
        if (normalizedType) {
          row = db.prepare(
            "SELECT * FROM data_questions WHERE content LIKE ? ESCAPE '\\' AND type = ? AND deleted_at IS NULL LIMIT 1"
          ).get(`%${escaped}%`, normalizedType);
        } else {
          row = db.prepare(
            "SELECT * FROM data_questions WHERE content LIKE ? ESCAPE '\\' AND deleted_at IS NULL LIMIT 1"
          ).get(`%${escaped}%`);
        }
      }
    }

    return row || null;
  }

  // Call AI to get answer
  async function callAIForAnswer(db, content, type, options, blankCount, timeoutSec) {
    let provider;
    try {
      provider = db.prepare('SELECT * FROM ai_providers WHERE is_default = 1').get();
      if (!provider) provider = db.prepare('SELECT * FROM ai_providers ORDER BY id ASC LIMIT 1').get();
    } catch {}
    if (!provider || !provider.model) return null;

    // 记录本次 AI 调用的原始响应与推理过程（供统一日志落库）
    const lastMeta = { provider: provider.name, model: provider.model, raw_response: null, reasoning: null };

    const fill = isFillType(type);
    const short = isShortType(type);
    const needStrictFill = fill && blankCount > 1;
    const canonicalType = normalizeType(type) || type || '未知';

    function buildPrompt(strict) {
      let prompt = `你是一个专业的答题助手。请分析以下题目，给出正确答案。

题型：${canonicalType}
题目：${content}`;

      if (options && options.length > 0 && !fill && !short) {
        prompt += `\n选项：${options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join(' ')}`;
      }

      prompt += `

要求：
1. 只需要给出正确答案，不需要解析
2. 严格按照以下JSON格式输出，不要输出其他任何内容
输出格式：{"answer":["答案1"]}`;

      if (fill) {
        if (needStrictFill) {
          prompt += `
- 本题是填空题，共有 ${blankCount} 个空（answer_1 到 answer_${blankCount}），必须按题面空位顺序返回 ${blankCount} 个答案
- answer 数组必须正好有 ${blankCount} 个元素，每个元素对应一个空
- 不要把多个空合并成一个字符串，不要额外添加分隔符
- 示例：{"answer":["第1空答案","第2空答案","第3空答案"]}
- 示例仅展示结构，实际 answer 元素数量必须等于 ${blankCount}`;
          if (strict) {
            prompt += `\n- 上一次返回的 answer 数量不等于 ${blankCount}，请严格纠正`;
          }
        } else {
          prompt += `\n- 填空题 answer 数组只有1个元素，为答案文本`;
        }
      } else if (short) {
        prompt += `\n- 简答题 answer 数组只有1个元素，为完整答案文本`;
      } else {
        prompt += `
- 单选题和判断题 answer 数组只有1个元素，多选题有多个
- 必须返回选项的完整文本内容，不要返回字母编号`;
      }

      prompt += `
- 答案中不要使用双引号，如果必须引用请用单引号
- 不要输出JSON以外的任何内容`;
      return prompt;
    }

    async function request(prompt) {
      const url = provider.base_url.replace(/\/+$/, '') + '/chat/completions';
      const timeoutMs = Math.max(10000, Math.min(300000, (timeoutSec || 30) * 1000));
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

      // 检测题目中的图片 URL，构建 multimodal content
      const imageUrls = extractImageUrls(content);
      const userContent = imageUrls.length > 0
        ? buildUserContent(stripImageUrls(prompt), imageUrls)
        : prompt;

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${provider.api_key}`,
          },
          body: JSON.stringify({
            model: provider.model,
            messages: [
              { role: 'system', content: '你是一个答题助手，只输出JSON格式的结果。' },
              { role: 'user', content: userContent },
            ],
            temperature: 0.1,
            stream: false,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!response.ok) return null;

        const data = await response.json();
        const message = data.choices?.[0]?.message || {};
        const reply = message.content || '';
        // 采集 LLM 原始回复与推理过程（思考模式模型返回 reasoning_content）
        lastMeta.raw_response = reply;
        lastMeta.reasoning = message.reasoning_content ?? null;
        const jsonMatch = reply.match(/\{[\s\S]*\}/);
        if (!jsonMatch) return null;

        let raw = null;
        try {
          const parsed = JSON.parse(jsonMatch[0]);
          if (Array.isArray(parsed.answer)) {
            raw = parsed.answer;
          } else if (parsed.answer !== undefined && parsed.answer !== null) {
            raw = [String(parsed.answer)];
          }
        } catch {
          // Try regex fallback
          const ansMatch = reply.match(/"answer"\s*:\s*\[([\s\S]*?)\]/);
          if (ansMatch) {
            const items = [];
            const re = /"((?:[^"\\]|\\.)*)"/g;
            let m;
            while ((m = re.exec(ansMatch[1])) !== null) items.push(m[1]);
            if (items.length > 0) raw = items;
          }
        }

        if (!raw || raw.length === 0) return null;

        return normalizeAnswers(raw, type, options, blankCount);
      } catch {
        clearTimeout(timeoutId);
        return null;
      }
    }

    let answers = await request(buildPrompt(false));
    if (needStrictFill && !validFillAnswers(answers, blankCount)) {
      answers = await request(buildPrompt(true));
    }
    if (needStrictFill && !validFillAnswers(answers, blankCount)) return null;
    if (!answers || answers.length === 0) return null;
    // 携带本次调用的原始响应/推理过程供统一日志落库（严格模式重试后取最后一次）
    return { answers, meta: { ...lastMeta } };
  }

  // Save AI result to local DB
  function saveToLocalDB(db, content, type, options, answers, opts = {}) {
    try {
      const normalizedType = normalizeType(type) || '单选题';
      const normalizedContent = normalizeContent(content);
      const hash = md5(normalizedType + normalizedContent);
      const now = localNow();

      // Check if already exists (including trash)
      const existing = db.prepare('SELECT id, answers FROM data_questions WHERE md5 = ? LIMIT 1').get(hash);
      if (existing) {
        // 旧缓存修复：多空填空题如果只存了一个字符串，AI 重新拿到有效数组后更新它。
        if (opts.replaceInvalid && isFillType(normalizedType) && opts.blankCount > 1) {
          const oldAnswers = safeParse(existing.answers);
          if (!Array.isArray(oldAnswers) || oldAnswers.length !== opts.blankCount) {
            db.prepare('UPDATE data_questions SET answers = ?, updated_at = ? WHERE id = ?')
              .run(JSON.stringify(answers), now, existing.id);
          }
        }
        return;
      }

      // Normalize options before saving
      let normalizedOpts = normalizeOptions(options);
      // 填空题和简答题本身没有选项，置空避免存入垃圾数据
      if (isFillType(normalizedType) || isShortType(normalizedType)) {
        normalizedOpts = null;
      }

      // 提取图片 URL，从 content 中剥离，单独存入 images 字段
      const imageUrls = extractImageUrls(normalizedContent);
      const cleanContent = imageUrls.length > 0 ? stripImageUrls(normalizedContent) : normalizedContent;

      db.prepare(`
        INSERT INTO data_questions (created_at, updated_at, md5, type, content, options, answers, right_status, category, images)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, '默认', ?)
      `).run(now, now, hash, normalizedType, cleanContent,
        normalizedOpts ? JSON.stringify(normalizedOpts) : null,
        JSON.stringify(answers),
        imageUrls.length > 0 ? JSON.stringify(imageUrls) : null);
    } catch (e) {
      console.error('[external] 自动入库失败:', e.message);
    }
  }

  // Normalize answer for yatori format (text content, not letter indices)
  function normalizeAnswerForYatori(row) {
    const answers = safeParse(row.answers);
    if (!Array.isArray(answers)) return [];
    const type = normalizeType(row.type);
    return answers.map(a => {
      const s = String(a).trim();
      if (isFillType(type) || isShortType(type)) return s;
      // 选择题如果是纯字母，可能是未归一化的选项索引，保留原样
      if (/^[A-Za-z]$/.test(s)) return s;
      const stripped = s.replace(/^[A-Za-z][.\s、·:：]+/, '').trim();
      return stripped || s;
    }).filter(Boolean);
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function ensureToday(source) {
    const today = todayStr();
    if (stats[source].today !== today) {
      stats[source] = { total: 0, local: 0, ai: 0, notFound: 0, today };
    }
  }

  // ========== Core Query Logic ==========

  async function queryQuestion(source, content, type, options) {
    const db = getDb();
    const config = getExternalConfig(db);
    const start = Date.now();
    const canonicalType = normalizeType(type) || type || '';
    const fill = isFillType(canonicalType);
    const short = isShortType(canonicalType);
    const blankCount = fill
      ? extractBlankIds(content, source === 'yatori' ? options : null).length
      : 0;

    // Check if source is enabled
    if (source === 'yatori' && !config.yatori_enabled) {
      return { answers: [], type: '', source: 'disabled' };
    }
    if (source === 'ocs' && !config.ocs_enabled) {
      return { answers: [], type: '', source: 'disabled' };
    }

    ensureToday(source);
    stats[source].total++;

    // 1. Search local DB
    const local = findInLocalDB(db, content, canonicalType);
    if (local) {
      const answers = normalizeAnswerForYatori(local);
      // 多空填空题：旧缓存可能只有一个字符串，数量不匹配时视为失效，继续走 AI
      const localValid = !fill || blankCount <= 1 || answers.length === blankCount;
      if (answers.length > 0 && localValid) {
        const costMs = Date.now() - start;
        stats[source].local++;
        logQuery(db, source, content, type, 'local', answers, costMs);
        return { answers, type: local.type, source: 'local', costMs };
      }
    }

    // 2. AI fallback
    // Update semaphore max if config changed
    if (aiSemaphore._max !== config.max_concurrent_ai) {
      aiSemaphore = new Semaphore(config.max_concurrent_ai);
    }

    await aiSemaphore.acquire();
    try {
      // 题面归一化只用于 AI；缓存 key 仍使用原始 content，避免改变历史缓存命中。
      const normalizedBase = normalizeContent(content) || content;
      const cleanContent = fill ? normalizeFillContent(normalizedBase) : normalizedBase;
      // 填空题和简答题不需要选项，且空位 ID 不能当选项传给 AI
      const cleanOptions = fill || short ? null : normalizeOptions(options);
      const aiResult = await callAIForAnswer(db, cleanContent, canonicalType, cleanOptions, blankCount, config.ai_timeout);
      const aiAnswers = aiResult?.answers;
      const aiMeta = aiResult?.meta || {};
      const costMs = Date.now() - start;

      if (aiAnswers && aiAnswers.length > 0) {
        stats[source].ai++;
        logQuery(db, source, content, type, 'ai', aiAnswers, costMs, aiMeta);

        // Auto-save：使用原始 content，保证与本地查询的缓存 key 一致
        if (config.auto_save) {
          saveToLocalDB(db, content, canonicalType, cleanOptions, aiAnswers, {
            replaceInvalid: true,
            blankCount,
          });
        }

        return { answers: aiAnswers, type: canonicalType || type || '单选题', source: 'ai', costMs };
      }

      stats[source].notFound++;
      logQuery(db, source, content, type, 'not_found', [], costMs, aiMeta);
      return { answers: [], type: canonicalType || type || '', source: 'not_found', costMs };
    } finally {
      aiSemaphore.release();
    }
  }

  // ========== Access Guard ==========

  // Extract token from query (?token=), X-API-Key header, or Authorization: Bearer
  function extractProvidedToken(req) {
    const q = req.query && req.query.token;
    if (q && typeof q === 'string' && q.trim()) return q.trim();
    const apiKeyHeader = req.get('x-api-key');
    if (apiKeyHeader && apiKeyHeader.trim()) return apiKeyHeader.trim();
    const auth = req.get('authorization');
    if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return '';
  }

  // Constant-time string comparison (hash both to fixed length first)
  function safeEqual(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  // Guard for tool-facing endpoints (/yatori, /ocs).
  // 403 body serves both protocols: OCS reads code/msg, yatori reads type/answers.
  function externalGuard(req, res, next) {
    const db = getDb();
    const config = getExternalConfig(db);
    if (!config.external_enabled) {
      return res.status(403).json({ code: 0, msg: '接口已禁用', type: '单选', answers: [] });
    }
    const provided = extractProvidedToken(req);
    if (!config.external_api_key || !provided || !safeEqual(config.external_api_key, provided)) {
      return res.status(403).json({ code: 0, msg: '密钥无效', type: '单选', answers: [] });
    }
    next();
  }

  // ========== Yatori Endpoint ==========

  // POST /api/external/yatori
  router.post('/yatori', externalGuard, async (req, res) => {
    try {
      const parsed = yatoriAdapter.parseRequest(req);
      if (!parsed.content && !parsed.hash) {
        return res.status(400).json({ type: '单选', answers: [] });
      }

      const result = await queryQuestion('yatori', parsed.content, parsed.type, parsed.options);
      res.json(yatoriAdapter.formatResponse(result, parsed.type));
    } catch (err) {
      console.error('[external] Yatori 查询错误:', err.message);
      res.json({ type: '单选', answers: [] });
    }
  });

  // ========== OCS Endpoint ==========

  // GET /api/external/ocs
  router.get('/ocs', externalGuard, async (req, res) => {
    try {
      const parsed = ocsAdapter.parseRequest(req.query);
      if (!parsed.title) {
        return res.json({ code: 0, msg: '缺少 title 参数' });
      }

      const result = await queryQuestion('ocs', parsed.title, parsed.type, parsed.options);
      res.json(ocsAdapter.formatResponse(result, parsed.title));
    } catch (err) {
      console.error('[external] OCS 查询错误:', err.message);
      res.json({ code: 0, msg: '服务器错误' });
    }
  });

  // POST /api/external/ocs (also support POST)
  router.post('/ocs', externalGuard, async (req, res) => {
    try {
      const parsed = ocsAdapter.parseRequest(req.body);
      if (!parsed.title) {
        return res.json({ code: 0, msg: '缺少 title 参数' });
      }

      const result = await queryQuestion('ocs', parsed.title, parsed.type, parsed.options);
      res.json(ocsAdapter.formatResponse(result, parsed.title));
    } catch (err) {
      console.error('[external] OCS 查询错误:', err.message);
      res.json({ code: 0, msg: '服务器错误' });
    }
  });

  // ========== Config Endpoints ==========

  // GET /api/external/config
  router.get('/config', (req, res) => {
    try {
      const db = getDb();
      const config = getExternalConfig(db);
      res.json(config);
    } catch (err) { sendError(res, err, 'GET /api/external/config'); }
  });

  // PUT /api/external/config
  router.put('/config', (req, res) => {
    try {
      const db = getDb();
      const updates = req.body;
      const allowed = ['yatori_enabled', 'ocs_enabled', 'external_enabled', 'max_concurrent_ai', 'ai_timeout', 'auto_save'];
      for (const [key, value] of Object.entries(updates)) {
        if (allowed.includes(key)) {
          setExternalConfig(db, key, value);
        }
      }
      // Update semaphore if max_concurrent_ai changed
      if (updates.max_concurrent_ai !== undefined) {
        aiSemaphore = new Semaphore(updates.max_concurrent_ai);
      }
      res.json({ message: '配置已更新' });
    } catch (err) { sendError(res, err, 'PUT /api/external/config'); }
  });

  // POST /api/external/api-key/regenerate — rotate the external access key
  router.post('/api-key/regenerate', (req, res) => {
    try {
      const db = getDb();
      const key = crypto.randomBytes(16).toString('hex');
      setExternalConfig(db, 'external_api_key', key);
      res.json({ api_key: key, message: '密钥已重新生成，旧密钥立即失效，请同步更新工具配置' });
    } catch (err) { sendError(res, err, 'POST /api/external/api-key/regenerate'); }
  });

  // ========== Stats Endpoint ==========

  // GET /api/external/stats
  router.get('/stats', (req, res) => {
    try {
      const db = getDb();
      ensureToday('yatori');
      ensureToday('ocs');

      // Get today's stats from DB for persistence
      const today = todayStr();
      let dbStats = { yatori: { total: 0, local: 0, ai: 0 }, ocs: { total: 0, local: 0, ai: 0 } };
      try {
        const rows = db.prepare(`
          SELECT scene, result, COUNT(*) as cnt
          FROM ai_call_logs
          WHERE scene IN ('external_yatori', 'external_ocs') AND date(created_at) = ?
          GROUP BY scene, result
        `).all(today);
        for (const r of rows) {
          const source = r.scene === 'external_yatori' ? 'yatori' : r.scene === 'external_ocs' ? 'ocs' : null;
          if (source && dbStats[source]) {
            dbStats[source].total += r.cnt;
            if (r.result === 'local') dbStats[source].local = r.cnt;
            if (r.result === 'ai') dbStats[source].ai = r.cnt;
            if (r.result === 'not_found') dbStats[source].notFound = r.cnt;
          }
        }
      } catch {}

      // Merge with in-memory (in-memory may have more recent counts before flush)
      res.json({
        today,
        yatori: {
          total: Math.max(stats.yatori.total, dbStats.yatori.total),
          local: Math.max(stats.yatori.local, dbStats.yatori.local),
          ai: Math.max(stats.yatori.ai, dbStats.yatori.ai),
          notFound: Math.max(stats.yatori.notFound, dbStats.yatori.notFound || 0),
        },
        ocs: {
          total: Math.max(stats.ocs.total, dbStats.ocs.total),
          local: Math.max(stats.ocs.local, dbStats.ocs.local),
          ai: Math.max(stats.ocs.ai, dbStats.ocs.ai),
          notFound: Math.max(stats.ocs.notFound, dbStats.ocs.notFound || 0),
        },
        semaphore: { current: aiSemaphore.current, waiting: aiSemaphore.waiting },
      });
    } catch (err) { sendError(res, err, 'GET /api/external/stats'); }
  });

  // ========== Logs Endpoint ==========

  // GET /api/external/logs —— 题库对接页「最近 50 条」预览
  // 数据源为统一的 ai_call_logs，映射为预览所需的旧字段格式
  router.get('/logs', (req, res) => {
    try {
      const db = getDb();
      const limit = Math.max(1, Math.min(200, parseInt(req.query.limit) || 50));
      const source = req.query.source; // yatori / ocs
      const result = req.query.result;

      let sql = `SELECT scene, caller, result, content, type, answer, cost_ms, created_at
                 FROM ai_call_logs WHERE scene IN ('external_yatori', 'external_ocs')`;
      const params = [];

      if (source === 'yatori' || source === 'ocs') {
        sql += ' AND scene = ?';
        params.push(`external_${source}`);
      }
      if (result && ['local', 'ai', 'not_found'].includes(result)) {
        sql += ' AND result = ?';
        params.push(result);
      }

      sql += ' ORDER BY id DESC LIMIT ?';
      params.push(limit);

      const rows = db.prepare(sql).all(...params).map(r => ({
        source: r.scene === 'external_yatori' ? 'yatori' : 'ocs',
        result: r.result,
        content: r.content,
        type: r.type,
        answer: (() => { try { return (JSON.parse(r.answer || '[]') || []).join(', '); } catch { return r.answer || ''; } })(),
        cost_ms: r.cost_ms,
        created_at: r.created_at,
      }));
      res.json(rows);
    } catch (err) { sendError(res, err, 'GET /api/external/logs'); }
  });

  return router;
};
