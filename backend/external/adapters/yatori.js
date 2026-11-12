// Yatori 平台适配器：只负责 Yatori 的入参解析与响应包装。

function parseRequest(req) {
  const { type, content, hash, options } = req.body || {};
  return {
    type,
    content: content || '',
    hash: hash || '',
    options,
  };
}

function yatoriType(type) {
  if (!type) return '单选';
  if (type.includes('单选')) return '单选';
  if (type.includes('多选')) return '多选';
  if (type.includes('判断')) return '判断';
  if (type.includes('填空')) return '填空';
  if (type.includes('简答')) return '简答';
  return '单选';
}

function formatResponse(result, fallbackType) {
  return {
    type: yatoriType(result.type || fallbackType),
    answers: Array.isArray(result.answers) ? result.answers : [],
  };
}

module.exports = { parseRequest, yatoriType, formatResponse };
