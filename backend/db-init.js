#!/usr/bin/env node
/**
 * 数据库初始化脚本
 * 运行此脚本将创建 default.db 并初始化表结构和默认数据。
 * 如果 default.db 已存在，不会覆盖（安全运行）。
 *
 * 用法: node db-init.js
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { localNow } = require('./utils');

// 与 server.js 保持一致：支持 DATA_DIR 环境变量覆盖，默认存放在项目根目录 data/
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'default.db');

// data/ 目录不入 Git，全新下载时自动创建
fs.mkdirSync(DATA_DIR, { recursive: true });

if (fs.existsSync(DB_PATH)) {
  console.log('[db-init] default.db 已存在，跳过初始化。');
  process.exit(0);
}

console.log('[db-init] 正在创建 default.db ...');

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS data_questions (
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
    images      TEXT,
    analysis    TEXT,
    ai_answer   TEXT,
    ai_answer_status TEXT DEFAULT NULL
  );

  CREATE TABLE IF NOT EXISTS data_categories (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    score       INTEGER,
    notes       TEXT,
    created_at  DATETIME
  );

  CREATE INDEX IF NOT EXISTS idx_questions_type ON data_questions(type);
  CREATE INDEX IF NOT EXISTS idx_questions_category ON data_questions(category);
  CREATE INDEX IF NOT EXISTS idx_questions_created_at ON data_questions(created_at);
  CREATE INDEX IF NOT EXISTS idx_questions_deleted_at ON data_questions(deleted_at);

  CREATE TABLE IF NOT EXISTS ai_providers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    base_url    TEXT NOT NULL,
    api_key     TEXT NOT NULL,
    model       TEXT DEFAULT '',
    is_default  INTEGER DEFAULT 0,
    enabled     INTEGER DEFAULT 1,
    created_at  DATETIME,
    updated_at  DATETIME
  );

  CREATE TABLE IF NOT EXISTS external_config (
    key         TEXT PRIMARY KEY,
    value       TEXT,
    updated_at  DATETIME
  );

  CREATE TABLE IF NOT EXISTS ai_call_logs (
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
  );

  CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_call_logs(created_at);
  CREATE INDEX IF NOT EXISTS idx_ai_logs_scene ON ai_call_logs(scene);
  CREATE INDEX IF NOT EXISTS idx_ai_logs_result ON ai_call_logs(result);

  CREATE TABLE IF NOT EXISTS users (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    username          TEXT NOT NULL UNIQUE,
    password          TEXT NOT NULL,
    role              TEXT NOT NULL DEFAULT 'user',
    display_name      TEXT,
    restriction_mode  TEXT DEFAULT 'allow',
    created_at        DATETIME,
    updated_at        DATETIME,
    last_login_at     DATETIME,
    is_active         INTEGER DEFAULT 1,
    failed_attempts   INTEGER DEFAULT 0,
    locked_until      DATETIME,
    can_use_admin_ai  INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS user_category_restrictions (
    user_id      INTEGER NOT NULL,
    category     TEXT NOT NULL,
    created_at   DATETIME,
    PRIMARY KEY (user_id, category),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_ai_providers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     INTEGER NOT NULL,
    name        TEXT NOT NULL,
    base_url    TEXT NOT NULL,
    api_key     TEXT NOT NULL,
    model       TEXT DEFAULT '',
    is_default  INTEGER DEFAULT 0,
    enabled     INTEGER DEFAULT 1,
    created_at  DATETIME,
    updated_at  DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_user_ai_providers_user ON user_ai_providers(user_id);

  CREATE TABLE IF NOT EXISTS user_ai_prompts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL,
    prompt_key    TEXT NOT NULL,
    system_prompt TEXT,
    user_prompt   TEXT,
    created_at    DATETIME,
    updated_at    DATETIME,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, prompt_key)
  );

  CREATE INDEX IF NOT EXISTS idx_user_ai_prompts_user ON user_ai_prompts(user_id);

  CREATE TABLE IF NOT EXISTS site_settings (
    key         TEXT PRIMARY KEY,
    value       TEXT,
    updated_at  DATETIME
  );
`);

// Insert default category
const now = localNow();
db.prepare("INSERT OR IGNORE INTO data_categories (name, created_at) VALUES (?, ?)").run('默认', now);

// Insert default admin user
const adminHash = bcrypt.hashSync('admin123', 10);
db.prepare("INSERT OR IGNORE INTO users (username, password, role, display_name, created_at) VALUES (?, ?, ?, ?, ?)")
  .run('admin', adminHash, 'admin', '管理员', now);

// Seed external API defaults: master switch on + random access key (32 hex chars)
db.prepare("INSERT OR IGNORE INTO external_config (key, value, updated_at) VALUES ('external_enabled', 'true', ?)").run(now);
db.prepare("INSERT OR IGNORE INTO external_config (key, value, updated_at) VALUES ('external_api_key', ?, ?)")
  .run(JSON.stringify(crypto.randomBytes(16).toString('hex')), now);

db.close();

console.log('[db-init] default.db 创建完成！');
console.log('[db-init]   - data_questions 表已就绪');
console.log('[db-init]   - data_categories 表已就绪（默认分类）');
console.log('[db-init]   - ai_providers 表已就绪（AI 服务商配置）');
console.log('[db-init]   - external_config 表已就绪（题库对接配置）');
console.log('[db-init]   - ai_call_logs 表已就绪（统一 AI 调用日志）');
console.log('[db-init]   - users 表已就绪（用户管理）');
console.log('[db-init]   - site_settings 表已就绪（网站设置）');
console.log('[db-init]   - 默认管理员账号: admin / admin123');
console.log('[db-init]   - 性能索引已创建');
