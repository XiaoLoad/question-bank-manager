const express = require('express');

module.exports = function (getDb, { sendError, localNow }) {
  const router = express.Router();

  // GET /api/ai-logs —— 统一 AI 调用日志（分页 + 筛选）
  // 仅管理员可访问（挂载处已加 adminRequired）
  router.get('/', (req, res) => {
    try {
      const db = getDb();
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const pageSize = Math.max(1, Math.min(200, parseInt(req.query.pageSize) || 50));
      const scene = req.query.scene;
      const result = req.query.result;
      const caller = req.query.caller;
      const keyword = req.query.keyword;

      let where = ' WHERE 1=1';
      const params = [];
      if (scene && ['external_yatori', 'external_ocs', 'analyze', 'analyze_stream'].includes(scene)) {
        where += ' AND scene = ?';
        params.push(scene);
      }
      if (result && ['local', 'ai', 'not_found', 'success', 'error', 'unknown'].includes(result)) {
        where += ' AND result = ?';
        params.push(result);
      }
      if (caller) {
        where += ' AND caller = ?';
        params.push(caller);
      }
      if (keyword) {
        where += ' AND (content LIKE ? OR answer LIKE ?)';
        params.push(`%${keyword}%`, `%${keyword}%`);
      }

      const total = db.prepare(`SELECT COUNT(*) c FROM ai_call_logs${where}`).get(...params).c;
      const rows = db.prepare(
        `SELECT * FROM ai_call_logs${where} ORDER BY id DESC LIMIT ? OFFSET ?`
      ).all(...params, pageSize, (page - 1) * pageSize);

      res.json({ rows, total, page, pageSize });
    } catch (err) { sendError(res, err, 'GET /api/ai-logs'); }
  });

  // DELETE /api/ai-logs —— 清理日志（days=0 清空全部）
  router.delete('/', (req, res) => {
    try {
      const db = getDb();
      const days = req.body.days !== undefined ? parseInt(req.body.days) : 30;
      if (days === 0) {
        const r = db.prepare('DELETE FROM ai_call_logs').run();
        return res.json({ message: `已清空 ${r.changes} 条日志` });
      }
      // 与 localNow 写入格式一致（本地时区无后缀），避免时区偏差
      const cutoff = localNow(new Date(Date.now() - days * 86400000));
      const r = db.prepare('DELETE FROM ai_call_logs WHERE created_at < ?').run(cutoff);
      res.json({ message: `已清理 ${r.changes} 条日志` });
    } catch (err) { sendError(res, err, 'DELETE /api/ai-logs'); }
  });

  return router;
};
