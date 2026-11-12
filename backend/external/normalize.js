// 题库平台无关的题目/答案规范化工具。
// 目标：Yatori、OCS 使用同一套标准题型与答案结构，平台差异只留在 adapters。

const TYPE_MAP = {
  '单选': '单选题',
  '单选题': '单选题',
  single: '单选题',
  '多选': '多选题',
  '多选题': '多选题',
  multiple: '多选题',
  '判断': '判断题',
  '判断题': '判断题',
  judgement: '判断题',
  judgment: '判断题',
  '填空': '填空题',
  '填空题': '填空题',
  completion: '填空题',
  fill: '填空题',
  '简答': '简答题',
  '简答题': '简答题',
  essay: '简答题',
  short: '简答题',
};

const CHOICE_TYPES = new Set(['单选题', '多选题', '判断题']);

function normalizeType(type) {
  return TYPE_MAP[String(type || '').trim()] || type || '';
}

function isChoiceType(type) {
  return CHOICE_TYPES.has(normalizeType(type));
}

function isFillType(type) {
  return normalizeType(type) === '填空题';
}

function isShortType(type) {
  return normalizeType(type) === '简答题';
}

// 与旧版 external.js 保持一致：仅做空白/编码规范化，不剥 HTML（避免改变缓存 key）。
function normalizeContent(str) {
  if (!str) return '';
  return str
    .replace(/\+/g, ' ')
    .replace(/\u00a0/gi, ' ')
    .replace(/\s*-\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 把填空题的 input/code 空位替换成（第N空），便于 AI 按顺序返回答案。
function normalizeFillContent(str) {
  return String(str || '')
    .replace(
      /<input[^>]*name=["']answer_(\d+)["'][^>]*\/?>/gi,
      (_, n) => `（第${n}空）`,
    )
    .replace(
      /<code[^>]*name=["']answer_(\d+)["'][^>]*>[\s\S]*?<\/code>/gi,
      (_, n) => `（第${n}空）`,
    );
}

// 从题面 HTML 提取空位 ID；没有 HTML 时回退使用 options 中的数字 ID。
function extractBlankIds(content, options) {
  const ids = [];
  const re = /name=["']answer_(\d+)["']/gi;
  let m;
  while ((m = re.exec(String(content || ''))) !== null) {
    ids.push(m[1]);
  }
  if (ids.length > 0) return ids;

  if (Array.isArray(options)) {
    return options.map((v) => String(v)).filter((v) => /^\d+$/.test(v));
  }
  return [];
}

// 单字符串兜底拆分：只作为 AI 未按数组返回时的补偿。
function splitFillAnswerFallback(answers, blankCount) {
  if (!Array.isArray(answers) || answers.length !== 1 || blankCount <= 1) return null;
  const text = String(answers[0] || '').trim();
  if (!text) return null;

  let parts = text
    .split(/[;；|｜\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length !== blankCount) {
    parts = text
      .split(/[,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return parts.length === blankCount ? parts : null;
}

function validFillAnswers(answers, blankCount) {
  if (!Array.isArray(answers) || answers.length === 0) return false;
  if (!blankCount || blankCount <= 1) return answers.length === 1;
  return answers.length === blankCount;
}

// Normalize AI answers: 选择题映射为完整选项文本；填空/简答只做 trim。
function normalizeAnswers(answer, type, options, blankCount = 0) {
  if (!answer || answer.length === 0) return answer;

  const canonicalType = normalizeType(type);

  if (isChoiceType(canonicalType)) {
    const opts = Array.isArray(options) ? options : [];
    const letterMap = {};
    opts.forEach((opt, i) => {
      const letter = String.fromCharCode(65 + i);
      letterMap[letter] = opt;
      const prefixMatch = String(opt).match(/^[A-Z][.\s、·:：]+(.+)/);
      if (prefixMatch) letterMap[letter] = prefixMatch[1].trim();
    });

    return answer.map((a) => {
      const trimmed = String(a).trim();
      if (/^[A-Za-z]$/.test(trimmed) && letterMap[trimmed.toUpperCase()]) {
        return letterMap[trimmed.toUpperCase()];
      }
      if (opts.includes(trimmed)) return trimmed;
      const stripped = trimmed.replace(/^[A-Za-z][.\s、·:：]+/, '').trim();
      if (opts.includes(stripped)) return stripped;
      for (const opt of opts) {
        const optText = String(opt).replace(/^[A-Z][.\s、·:：]+/, '').trim();
        if (optText === trimmed || optText.includes(trimmed) || trimmed.includes(optText)) {
          return opt;
        }
      }
      return stripped || a;
    });
  }

  // 填空/简答：答案本身可能以 A. 开头，不能盲目剥前缀。
  let result = answer.map((a) => String(a).trim()).filter(Boolean);

  // 填空多空时，允许把 AI 偶发的单字符串按空位数兜底拆分。
  if (canonicalType === '填空题' && blankCount > 1 && result.length !== blankCount) {
    const split = splitFillAnswerFallback(answer, blankCount);
    if (split) result = split;
  }
  return result;
}

// Normalize options: split newline-joined arrays, strip trailing dashes, remove letter prefixes.
function normalizeOptions(options) {
  if (!Array.isArray(options)) return options;
  const result = [];
  for (const opt of options) {
    if (typeof opt === 'string' && opt.includes('\n')) {
      const parts = opt.split('\n').map((s) => s.trim()).filter(Boolean);
      result.push(...parts);
    } else {
      result.push(opt);
    }
  }

  let hasLetterPrefix = false;
  for (const opt of result) {
    if (typeof opt === 'string' && /^[A-Za-z][.\s、·:：]/.test(opt.trim())) {
      hasLetterPrefix = true;
      break;
    }
  }

  const cleaned = [];
  if (hasLetterPrefix) {
    for (const opt of result) {
      if (typeof opt === 'string') {
        const stripped = opt.trim().replace(/^[A-Za-z][.\s、·:：]*\s*/, '').trim();
        if (stripped) cleaned.push(stripped);
      } else {
        cleaned.push(opt);
      }
    }
  } else {
    cleaned.push(...result);
  }

  return cleaned
    .map((s) => (typeof s === 'string' ? s.replace(/-\s*$/, '').trim() : s))
    .filter(Boolean);
}

module.exports = {
  normalizeType,
  isChoiceType,
  isFillType,
  isShortType,
  normalizeContent,
  normalizeFillContent,
  extractBlankIds,
  splitFillAnswerFallback,
  validFillAnswers,
  normalizeAnswers,
  normalizeOptions,
};
