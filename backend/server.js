const express = require("express");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");
const bcrypt = require("bcryptjs");
const {
  localNow,
  safeParse,
  md5,
  sendError,
  extractImageUrls,
  stripImageUrls,
  buildUserContent,
  pickReferer,
  logAiCall,
} = require("./utils");

const app = express();
const PORT = process.env.PORT || 3000;

// ========== Constants ==========
// 运行时数据统一存放在项目根目录的 data/ 下（与 Docker 的 /app/data 结构一致），
// 容器/自定义部署通过 DATA_DIR 覆盖
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const CONFIG_PATH = path.join(DATA_DIR, "db-config.json");
const DEFAULT_DB_PATH = path.join(DATA_DIR, "default.db");
const UPLOADS_DIR = path.join(DATA_DIR, "databases");
const TMP_DIR = path.join(DATA_DIR, "tmp-uploads");
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

// ========== Config ==========
function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, "utf-8");
      const cfg = JSON.parse(raw);
      const validRecent = (cfg.recentPaths || []).filter((p) =>
        fs.existsSync(p),
      );
      if (validRecent.length === 0) validRecent.push(DEFAULT_DB_PATH);
      const currentPath =
        cfg.currentPath && fs.existsSync(cfg.currentPath)
          ? cfg.currentPath
          : DEFAULT_DB_PATH;
      return {
        currentPath,
        recentPaths: validRecent,
      };
    }
  } catch (e) {
    console.error("[config] 读取 db-config.json 失败:", e.message);
  }
  return {
    currentPath: DEFAULT_DB_PATH,
    recentPaths: [DEFAULT_DB_PATH],
  };
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf-8");
  } catch (e) {
    console.error("[config] 保存 db-config.json 失败:", e.message);
  }
}

// ========== Database Initialization ==========
function initDatabase(db) {
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  try {
    const integrity = db.pragma("integrity_check", { simple: true });
    if (integrity !== "ok") {
      console.error("[db] 数据库完整性检查失败:", integrity);
    }
  } catch (integrityErr) {
    console.error("[db] 数据库完整性检查异常:", integrityErr.message);
  }

  // Ensure data_questions table exists (external DB may not have it)
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS data_questions (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at  DATETIME,
      updated_at  DATETIME,
      deleted_at  DATETIME,
      md5         TEXT,
      type        TEXT NOT NULL,
      content     TEXT NOT NULL,
      options     BLOB,
      answers     BLOB,
      right_status INTEGER DEFAULT 0,
      category    TEXT DEFAULT '默认',
      images      TEXT
    )`);
  } catch {}

  // Migration: add images column
  try {
    db.exec(`ALTER TABLE data_questions ADD COLUMN images TEXT`);
  } catch {}

  // Migration: add analysis column (AI 解析缓存)
  try {
    db.exec(`ALTER TABLE data_questions ADD COLUMN analysis TEXT`);
  } catch {}

  // Migration: add ai_answer column (AI 答案缓存)
  try {
    db.exec(`ALTER TABLE data_questions ADD COLUMN ai_answer TEXT`);
  } catch {}

  // Migration: add ai_answer_status column (AI 答案标记状态)
  try {
    db.exec(
      `ALTER TABLE data_questions ADD COLUMN ai_answer_status TEXT DEFAULT NULL`,
    );
  } catch {}

  // Migration: add enabled column to ai_providers
  try {
    db.exec(`ALTER TABLE ai_providers ADD COLUMN enabled INTEGER DEFAULT 1`);
  } catch {}

  // Migration: add enabled column to user_ai_providers
  try {
    db.exec(
      `ALTER TABLE user_ai_providers ADD COLUMN enabled INTEGER DEFAULT 1`,
    );
  } catch {}

  // Ensure user_ai_prompts table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS user_ai_prompts (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id       INTEGER NOT NULL,
      prompt_key    TEXT NOT NULL,
      system_prompt TEXT,
      user_prompt   TEXT,
      created_at    DATETIME,
      updated_at    DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(user_id, prompt_key)
    )`);
  } catch {}

  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_user_ai_prompts_user ON user_ai_prompts(user_id)`,
    );
  } catch {}

  // Ensure data_categories table exists WITH score column
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS data_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      score INTEGER,
      created_at DATETIME
    )`);
  } catch {}

  // Auto-migrate: add missing columns to existing tables
  try {
    db.exec(
      `ALTER TABLE data_questions ADD COLUMN category TEXT DEFAULT '默认'`,
    );
  } catch {}
  try {
    db.exec(`ALTER TABLE data_categories ADD COLUMN score INTEGER`);
  } catch {}
  try {
    db.exec(`ALTER TABLE data_categories ADD COLUMN notes TEXT`);
  } catch {}

  // Indexes
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_questions_type ON data_questions(type)`,
    );
  } catch {}
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_questions_category ON data_questions(category)`,
    );
  } catch {}
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_questions_created_at ON data_questions(created_at)`,
    );
  } catch {}
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_questions_deleted_at ON data_questions(deleted_at)`,
    );
  } catch {}

  // Sync categories from questions
  try {
    const existing = db
      .prepare(
        "SELECT DISTINCT COALESCE(category, '默认') as name FROM data_questions WHERE deleted_at IS NULL",
      )
      .all();
    const insert = db.prepare(
      "INSERT OR IGNORE INTO data_categories (name, created_at) VALUES (@name, @created_at)",
    );
    const now = localNow();
    for (const row of existing) {
      insert.run({ name: row.name, created_at: now });
    }
  } catch {}

  // Ensure ai_providers table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS ai_providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key TEXT NOT NULL,
      model TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      created_at DATETIME,
      updated_at DATETIME
    )`);
  } catch {}

  // Ensure external_config table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS external_config (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at DATETIME
    )`);
  } catch {}

  // Ensure ai_call_logs table exists (统一 AI 调用日志：第三方答题 + 题目解析)
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS ai_call_logs (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      scene         TEXT NOT NULL,
      caller        TEXT NOT NULL,
      user_id       INTEGER,
      provider      TEXT,
      model         TEXT,
      raw_response  TEXT,
      reasoning     TEXT,
      answer        TEXT,
      result        TEXT NOT NULL,
      content       TEXT,
      type          TEXT,
      cost_ms       INTEGER,
      created_at    DATETIME
    )`);
  } catch {}
  try {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_call_logs(created_at)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_ai_logs_scene ON ai_call_logs(scene)`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_ai_logs_result ON ai_call_logs(result)`);
  } catch {}

  // 历史数据迁移：external_logs -> ai_call_logs（仅在新表为空时执行一次）
  try {
    const extExists = db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='external_logs'").get().c;
    if (extExists) {
      const extCount = db.prepare("SELECT COUNT(*) c FROM external_logs").get().c;
      const aiCount = db.prepare("SELECT COUNT(*) c FROM ai_call_logs").get().c;
      if (extCount > 0 && aiCount === 0) {
        const rows = db.prepare("SELECT * FROM external_logs ORDER BY id ASC").all();
        const insert = db.prepare(`INSERT INTO ai_call_logs
          (scene, caller, user_id, provider, model, raw_response, reasoning, answer, result, content, type, cost_ms, created_at)
          VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?)`);
        db.transaction(() => {
          for (const r of rows) {
            const scene = r.source === 'yatori' ? 'external_yatori'
              : r.source === 'ocs' ? 'external_ocs' : `external_${r.source || 'unknown'}`;
            const caller = r.source === 'yatori' ? 'Yatori'
              : r.source === 'ocs' ? 'OCS' : (r.source || '未知');
            insert.run(scene, caller, r.answer || '[]', r.result || 'unknown',
              r.content || '', r.type || '', r.cost_ms || 0, r.created_at);
          }
        })();
        console.log(`[db] 已迁移 ${rows.length} 条历史查询日志到 ai_call_logs`);
      }
      // 迁移成功后废弃旧表（仅在数据已完整落新表时删除）
      const newCount = db.prepare("SELECT COUNT(*) c FROM ai_call_logs").get().c;
      if (newCount >= extCount) {
        db.exec("DROP TABLE IF EXISTS external_logs");
        console.log('[db] external_logs 已废弃并移除');
      }
    }
  } catch (e) {
    console.error('[db] 外部日志迁移失败:', e.message);
  }

  // Ensure users table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE,
      password      TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'user',
      display_name  TEXT,
      created_at    DATETIME,
      updated_at    DATETIME,
      last_login_at DATETIME,
      is_active     INTEGER DEFAULT 1
    )`);
  } catch {}

  // Ensure user_activity_logs table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS user_activity_logs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL,
      action      TEXT NOT NULL,
      detail      TEXT,
      created_at  DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id)
    )`);
  } catch {}
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_activity_logs_user ON user_activity_logs(user_id)`,
    );
  } catch {}
  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON user_activity_logs(created_at)`,
    );
  } catch {}

  // Ensure user_category_restrictions table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS user_category_restrictions (
      user_id      INTEGER NOT NULL,
      category     TEXT NOT NULL,
      created_at   DATETIME,
      PRIMARY KEY (user_id, category),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);
  } catch {}

  // Add restriction_mode column to users if not exists
  try {
    db.exec(
      `ALTER TABLE users ADD COLUMN restriction_mode TEXT DEFAULT 'allow'`,
    );
  } catch {}

  // Add login lockout columns to users if not exists
  try {
    db.exec(`ALTER TABLE users ADD COLUMN failed_attempts INTEGER DEFAULT 0`);
  } catch {}
  try {
    db.exec(`ALTER TABLE users ADD COLUMN locked_until DATETIME`);
  } catch {}

  // Add can_use_admin_ai column to users if not exists
  try {
    db.exec(`ALTER TABLE users ADD COLUMN can_use_admin_ai INTEGER DEFAULT 0`);
  } catch {}

  // Ensure user_ai_providers table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS user_ai_providers (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL,
      name        TEXT NOT NULL,
      base_url    TEXT NOT NULL,
      api_key     TEXT NOT NULL,
      model       TEXT DEFAULT '',
      is_default  INTEGER DEFAULT 0,
      created_at  DATETIME,
      updated_at  DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);
  } catch {}

  try {
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_user_ai_providers_user ON user_ai_providers(user_id)`,
    );
  } catch {}

  // Ensure site_settings table exists
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS site_settings (
      key         TEXT PRIMARY KEY,
      value       TEXT,
      updated_at  DATETIME
    )`);
  } catch {}

  // Migrate old announcement keys to new format
  try {
    const oldAnnouncement = db
      .prepare("SELECT value, updated_at FROM site_settings WHERE key = ?")
      .get("announcement");
    const oldEnabled = db
      .prepare("SELECT value FROM site_settings WHERE key = ?")
      .get("announcement_enabled");
    if (oldAnnouncement) {
      const now = localNow();
      db.prepare(
        "INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)",
      ).run(
        "announcement_modal",
        oldAnnouncement.value,
        oldAnnouncement.updated_at || now,
      );
      db.prepare("DELETE FROM site_settings WHERE key = ?").run("announcement");
      console.log("[db] 已迁移旧公告 key: announcement → announcement_modal");
    }
    if (oldEnabled) {
      db.prepare(
        "INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)",
      ).run("announcement_modal_enabled", oldEnabled.value, localNow());
      db.prepare("DELETE FROM site_settings WHERE key = ?").run(
        "announcement_enabled",
      );
      console.log(
        "[db] 已迁移旧公告 key: announcement_enabled → announcement_modal_enabled",
      );
    }
  } catch {}

  // Create default admin user if not exists
  try {
    const adminExists = db
      .prepare("SELECT id FROM users WHERE username = ?")
      .get("admin");
    if (!adminExists) {
      const hash = bcrypt.hashSync("admin123", 10);
      const now = localNow();
      db.prepare(
        "INSERT INTO users (username, password, role, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
      ).run("admin", hash, "admin", "管理员", now);
      console.log("[db] 已创建默认管理员账号: admin / admin123");
    }
  } catch {}
}

function openDatabase(dbPath) {
  const db = new Database(dbPath);
  initDatabase(db);
  return db;
}

function isSQLiteFile(filePath) {
  try {
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    return buf.toString("ascii", 0, 15) === "SQLite format 3";
  } catch {
    return false;
  }
}

function getDbStats(curDb) {
  try {
    const questionCount = curDb
      .prepare(
        "SELECT COUNT(*) as cnt FROM data_questions WHERE deleted_at IS NULL",
      )
      .get().cnt;
    const trashCount = curDb
      .prepare(
        "SELECT COUNT(*) as cnt FROM data_questions WHERE deleted_at IS NOT NULL",
      )
      .get().cnt;
    const categoryCount = curDb
      .prepare("SELECT COUNT(*) as cnt FROM data_categories")
      .get().cnt;
    return { questionCount, trashCount, categoryCount };
  } catch {
    return { questionCount: 0, trashCount: 0, categoryCount: 0 };
  }
}

// ========== Initialize DB on Startup ==========
const config = loadConfig();
let db;
try {
  db = openDatabase(config.currentPath);
  console.log(`[server] 数据库已加载: ${config.currentPath}`);
} catch (err) {
  console.error(`[server] 加载数据库失败: ${config.currentPath}`, err.message);
  if (config.currentPath !== DEFAULT_DB_PATH) {
    console.log("[server] 回退到默认数据库:", DEFAULT_DB_PATH);
    config.currentPath = DEFAULT_DB_PATH;
    config.recentPaths = [DEFAULT_DB_PATH];
    saveConfig(config);
    db = openDatabase(DEFAULT_DB_PATH);
  } else {
    process.exit(1);
  }
}

const getDb = () => db;
const setDb = (newDb) => {
  db = newDb;
};

// ========== Middleware ==========
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "..", "frontend", "dist")));

app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(
      `${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`,
    );
  });
  next();
});

// ========== Routes ==========
const helpers = {
  md5,
  safeParse,
  sendError,
  localNow,
  extractImageUrls,
  stripImageUrls,
  buildUserContent,
  logAiCall,
};

// Auth middleware
const auth = require("./middleware/auth")(getDb);

// Auth routes (public)
const authRouter = require("./routes/auth")(getDb, helpers, auth);
app.use("/api/auth", authRouter);

// User management routes (admin only)
const usersRouter = require("./routes/users")(getDb, helpers, auth);
app.use("/api/users", usersRouter);

// Activity logs routes (admin only)
const activityLogsRouter = require("./routes/activity-logs")(
  getDb,
  helpers,
  auth,
);
app.use("/api/activity-logs", activityLogsRouter);

// Routes with read access for all users, write access for admin only
const questionsRouter = require("./routes/questions")(getDb, helpers, auth);
const trashRouter = require("./routes/trash")(getDb, helpers, auth);
const statsRouter = require("./routes/stats")(getDb, helpers, auth);
const categoriesRouter = require("./routes/categories")(getDb, helpers, auth);
const backupRouter = require("./routes/backup")(
  getDb,
  helpers,
  auth,
  () => config.currentPath,
);
const aiRouter = require("./routes/ai")(getDb, helpers, auth);
const duplicatesRouter = require("./routes/duplicates")(getDb, helpers, auth);
const databaseRouter = require("./routes/database")(
  getDb,
  setDb,
  helpers,
  {
    config,
    DEFAULT_DB_PATH,
    UPLOADS_DIR,
    TMP_DIR,
    isSQLiteFile,
    openDatabase,
    getDbStats,
    loadConfig,
    saveConfig,
  },
  auth,
);
const quizRouter = require("./routes/quiz")(getDb, helpers, auth);
const userAiRouter = require("./routes/user-ai")(getDb, helpers, auth);

app.use("/api/questions", auth.authRequired, questionsRouter);
app.use("/api/trash", auth.authRequired, trashRouter);
app.use("/api/stats", auth.authRequired, statsRouter);
app.use("/api/categories", auth.authRequired, categoriesRouter);
app.use("/api/backup", auth.adminRequired, backupRouter);
app.use("/api/ai", auth.authRequired, aiRouter);
app.use("/api/ai/analyze", auth.authRequired);
app.use("/api/user-ai", userAiRouter);
app.use("/api/duplicates", auth.adminRequired, duplicatesRouter);
app.use("/api/database", auth.adminRequired, databaseRouter);
app.use("/api/quiz", auth.authRequired, quizRouter);

// External routes
// Tool-facing endpoints (/yatori, /ocs) are protected by an access key (see routes/external.js);
// management endpoints (config/logs/stats/api-key) require an admin JWT.
const externalRouter = require("./routes/external")(getDb, helpers);
app.use("/api/external/config", auth.adminRequired);
app.use("/api/external/logs", auth.adminRequired);
app.use("/api/external/stats", auth.adminRequired);
app.use("/api/external/api-key", auth.adminRequired);
app.use("/api/external", externalRouter);

// 统一 AI 调用日志（管理员只读）
const aiLogsRouter = require("./routes/ai-logs")(getDb, helpers);
app.use("/api/ai-logs", auth.adminRequired, aiLogsRouter);

// Site settings routes (GET public, PUT admin only)
const siteSettingsRouter = require("./routes/site-settings")(
  getDb,
  helpers,
  auth,
);
app.use("/api/site-settings", siteSettingsRouter);

// GET /api/proxy-image?url= — 图片代理：绕过图床防盗链（浏览器 Referer 为本站会被超星 cldisk 等拒绝）。
// 免认证（<img> 标签无法携带 Bearer header），做协议白名单 + 内网地址拦截 + 响应类型校验防 SSRF。
app.get("/api/proxy-image", async (req, res) => {
  const url = String(req.query.url || "");
  if (!/^https?:\/\//i.test(url)) return res.status(400).send("invalid url");
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return res.status(400).send("invalid url");
  }
  if (
    /^(localhost|127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/i.test(host) ||
    host === "::1"
  ) {
    return res.status(400).send("blocked host");
  }
  try {
    const headers = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    };
    const referer = pickReferer(url);
    if (referer) headers["Referer"] = referer;
    const resp = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(15000),
      redirect: "follow",
    });
    const type = resp.headers.get("content-type") || "";
    if (!resp.ok || !type.startsWith("image/"))
      return res.status(502).send("upstream error");
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0 || buf.length > 5 * 1024 * 1024)
      return res.status(502).send("invalid image");
    res.set("Content-Type", type.split(";")[0]);
    res.set("Cache-Control", "public, max-age=86400");
    res.send(buf);
  } catch {
    res.status(502).send("fetch failed");
  }
});

// ========== Vue Router fallback ==========
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname, "..", "frontend", "dist", "index.html"));
});

// ========== Error handlers ==========
app.use((err, req, res, _next) => {
  console.error("[Unhandled Error]", req.method, req.originalUrl, err);
  res.status(500).json({ error: "服务器内部错误" });
});

process.on("unhandledRejection", (reason) =>
  console.error("[Unhandled Rejection]", reason),
);
process.on("uncaughtException", (err) =>
  console.error("[Uncaught Exception]", err),
);

// ========== Graceful shutdown ==========
function gracefulShutdown(signal) {
  console.log(`\n[server] 收到 ${signal}，正在关闭数据库连接...`);
  try {
    const curDb = getDb();
    curDb.pragma("wal_checkpoint(TRUNCATE)");
    curDb.close();
    console.log("[server] 数据库已安全关闭，WAL 已合并");
  } catch (e) {
    console.error("[server] 关闭数据库时出错:", e.message);
  }
  process.exit(0);
}

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));

if (process.platform === "win32") {
  const readline = require("readline");
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  rl.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

// ========== Start ==========
app.listen(PORT, "0.0.0.0", () => {
  console.log(`[server] 题库管理已启动: http://localhost:${PORT}`);
  console.log(`[server] 当前数据库: ${config.currentPath}`);
  // 时区直接决定所有时间戳写库的墙钟时间，部署到服务器时务必核对
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '系统默认';
  console.log(`[server] 服务器时区: ${tz}（本地时间 ${localNow().slice(0, 19).replace('T', ' ')}）`);
});
