// 便携目录包打包脚本：产出一键启动的免安装版本（node.exe + backend + frontend/dist + 生产依赖）
// 用法：yarn build:portable
// 产物：dist-portable/question-bank-manager-portable/ 目录与同名 zip
//
// 关键约束：包内 node.exe 直接复制当前构建进程的执行文件（process.execPath），
// 保证与 node_modules 里 better-sqlite3 预编译二进制的 ABI 一致，避免启动报错。

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist-portable');
const APP_NAME = 'question-bank-manager-portable';
const STAGING = path.join(OUT_DIR, APP_NAME);

function log(msg) {
  console.log(`[portable] ${msg}`);
}

function dirSize(p) {
  let size = 0;
  for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
    const fp = path.join(p, entry.name);
    if (entry.isDirectory()) size += dirSize(fp);
    else {
      try { size += fs.statSync(fp).size; } catch {}
    }
  }
  return size;
}

function copyDir(src, dest, filter) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (filter && !filter(entry.name, src)) continue;
    const sp = path.join(src, entry.name);
    const dp = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(sp, dp, filter);
    else fs.copyFileSync(sp, dp);
  }
}

function removeDir(p) {
  fs.rmSync(p, { recursive: true, force: true });
}

// ========== 前置检查 ==========
const pkg = require(path.join(ROOT, 'package.json'));
const distIndex = path.join(ROOT, 'frontend', 'dist', 'index.html');
if (!fs.existsSync(distIndex)) {
  console.error('[portable] 未找到 frontend/dist/index.html，请先执行 yarn build:web 构建前端');
  process.exit(1);
}
if (!fs.existsSync(path.join(ROOT, 'node_modules', 'better-sqlite3'))) {
  console.error('[portable] 未找到 node_modules，请先执行 yarn install');
  process.exit(1);
}

// ========== 生产依赖清单（排除 devDependencies，减小包体） ==========
function listProductionPackages() {
  const out = execSync('npm ls --omit=dev --all --parseable', {
    cwd: ROOT,
    encoding: 'utf-8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const dirs = out.split(/\r?\n/).filter(Boolean);
  const nodeModulesRoot = path.join(ROOT, 'node_modules');
  const seen = new Set();
  const result = [];
  for (const d of dirs) {
    if (!d.startsWith(nodeModulesRoot)) continue; // 跳过根目录自身
    if (seen.has(d)) continue;
    seen.add(d);
    result.push(d);
  }
  return result;
}

// ========== 启动脚本（纯 ASCII，避免 bat 中文编码问题；中文说明见 使用说明.txt） ==========
function startBatContent() {
  return [
    '@echo off',
    'chcp 65001 >nul',
    'title Question Bank Manager',
    'cd /d "%~dp0"',
    'set PORT=3000',
    '',
    'netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>nul',
    'if %errorlevel%==0 (',
    '  echo [WARN] Port %PORT% is already in use. It may be running already.',
    '  echo        Opening http://localhost:%PORT% ...',
    '  start "" http://localhost:%PORT%',
    '  pause',
    '  exit /b 0',
    ')',
    '',
    'echo ==============================================',
    'echo   Question Bank Manager - Portable Edition',
    'echo   URL:    http://localhost:%PORT%',
    'echo   Login:  admin / admin123  (change it!)',
    'echo   Data:   .\\data\\  (backup by copying)',
    'echo ==============================================',
    'echo   Keep this window open while using.',
    'echo   Close this window to STOP the server.',
    'echo ==============================================',
    '',
    'rem 延迟约 2 秒后自动打开浏览器（等待服务就绪）',
    'start /min cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:%PORT%"',
    '',
    '.\\node.exe backend\\server.js',
    '',
    'echo Server exited.',
    'pause',
    '',
  ].join('\r\n');
}

// ========== 使用说明（UTF-8 BOM，记事本可正常显示中文） ==========
function readmeContent() {
  return [
    '题库管理系统 - 便携版',
    '======================',
    '',
    '【启动】',
    '  双击「启动.bat」，等待约 2 秒后浏览器会自动打开 http://localhost:3000',
    '',
    '【登录】',
    '  默认管理员账号：admin / admin123，登录后请在右上角修改密码。',
    '',
    '【停止】',
    '  直接关闭启动时的黑色命令行窗口即可停止服务。',
    '',
    '【数据与备份】',
    '  所有数据保存在本目录的 data\\ 文件夹内，备份只需复制该文件夹。',
    '',
    '【局域网访问】',
    '  其他设备（手机/平板）访问 http://本机IP:3000 即可。',
    '  首次启动时 Windows 防火墙弹窗请点「允许访问」。',
    '',
    '【常见问题】',
    '  1. 提示端口 3000 被占用：可能服务已在运行，脚本会直接打开页面；',
    '     如需换端口，用记事本编辑 启动.bat，把 set PORT=3000 改成其他数字。',
    '  2. 双击后闪退：请确认解压到了完整目录（包含 node.exe、backend、',
    '     node_modules），且没有放在需要管理员权限的目录（如 C:\\Program Files）。',
    '  3. 浏览器未自动打开：手动访问 http://localhost:3000。',
    '',
    `版本：v${pkg.version}（打包时间 ${new Date().toLocaleString('zh-CN')}）`,
    '',
  ].join('\r\n');
}

// ========== 主流程 ==========
function main() {
  const version = pkg.version;
  const zipName = `${APP_NAME}-v${version}.zip`;

  log(`版本 v${version}，Node ${process.version}（ABI 与预编译二进制一致）`);
  log(`清理旧的打包目录: ${STAGING}`);
  removeDir(STAGING);
  fs.mkdirSync(STAGING, { recursive: true });

  // 1. 后端源码
  log('复制 backend/ ...');
  copyDir(path.join(ROOT, 'backend'), path.join(STAGING, 'backend'));

  // 2. 已构建前端
  log('复制 frontend/dist/ ...');
  copyDir(path.join(ROOT, 'frontend', 'dist'), path.join(STAGING, 'frontend', 'dist'));

  // 3. 生产依赖（npm ls --omit=dev 解析出完整传递闭包）
  log('复制生产依赖 node_modules/（排除 devDependencies）...');
  const prodDirs = listProductionPackages();
  for (const src of prodDirs) {
    const rel = path.relative(path.join(ROOT, 'node_modules'), src);
    copyDir(src, path.join(STAGING, 'node_modules', rel));
  }
  log(`  共 ${prodDirs.length} 个生产依赖包`);

  // 4. package.json（运行时读取 version 等信息）与 CHANGELOG.md（关于页更新日志回退来源）
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(STAGING, 'package.json'));
  const changelog = path.join(ROOT, 'CHANGELOG.md');
  if (fs.existsSync(changelog)) {
    fs.copyFileSync(changelog, path.join(STAGING, 'CHANGELOG.md'));
  }

  // 5. node.exe（与当前构建环境完全一致的执行文件）
  log(`复制 node.exe: ${process.execPath}`);
  fs.copyFileSync(process.execPath, path.join(STAGING, 'node.exe'));

  // 6. 启动脚本与使用说明
  fs.writeFileSync(path.join(STAGING, '启动.bat'), startBatContent(), 'utf-8');
  fs.writeFileSync(path.join(STAGING, '使用说明.txt'), '\uFEFF' + readmeContent(), 'utf-8');

  // 7. 打 zip
  const zipPath = path.join(OUT_DIR, zipName);
  removeDir(zipPath);
  log(`压缩 zip: ${zipName} ...`);
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${STAGING}\\*' -DestinationPath '${zipPath}' -Force"`,
    { cwd: ROOT, stdio: 'inherit', maxBuffer: 64 * 1024 * 1024 },
  );

  const dirMb = (dirSize(STAGING) / 1048576).toFixed(1);
  const zipMb = (fs.statSync(zipPath).size / 1048576).toFixed(1);
  log('完成！');
  log(`  目录: ${STAGING}  (${dirMb} MB)`);
  log(`  压缩包: ${zipPath}  (${zipMb} MB)`);
}

main();
