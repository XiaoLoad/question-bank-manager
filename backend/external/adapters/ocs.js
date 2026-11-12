// OCS 平台适配器：只负责 OCS 的入参解析与响应包装。

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseOptions(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return String(raw).split('\\n').filter(Boolean);
  }
}

function parseRequest(input) {
  const { title, type, options } = input || {};
  return {
    title: title || '',
    type: type || '',
    options: parseOptions(options),
  };
}

function formatResponse(result, title) {
  const answers = Array.isArray(result.answers) ? result.answers : [];
  return {
    code: result.source === 'disabled' ? 0 : 1,
    question: escapeHtml(title),
    answer: answers.length > 0 ? answers.join('#') : '',
    answers,
    source: result.source,
    msg:
      result.source === 'not_found'
        ? '未找到答案'
        : result.source === 'disabled'
          ? '接口已禁用'
          : 'ok',
  };
}

module.exports = { parseRequest, formatResponse, escapeHtml };
