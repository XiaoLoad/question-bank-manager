<div align="center">

<img src="docs/images/logo.svg" alt="题库管理系统" width="96" />

# 题库管理系统

**给 yatori-go-console 和 OCS 网课助手，一个可视化的题库。**

一个基于 Web 的题库管理工具：直接读写 [yatori-go-quesbank](https://github.com/yatori-dev/yatori-go-quesbank) 的 SQLite 题库，提供题目管理、AI 答案校验、刷题练习，并以标准接口向 [yatori-go-console](https://github.com/yatori-dev/yatori-go-console) 和 [OCS 网课助手](https://github.com/ocsjs/ocsjs) 提供题库查询服务——可直接替代 quesbank 独立运行。

![Version](https://img.shields.io/github/v/tag/XiaoLoad/QuestionBankManagementSystem?sort=semver&label=version) ![License](https://img.shields.io/github/license/XiaoLoad/QuestionBankManagementSystem) ![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white) ![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-3.x_WAL-003B57?logo=sqlite&logoColor=white) ![Vue 3](https://img.shields.io/badge/Vue-3-4FC08D?logo=vuedotjs&logoColor=white) ![Vite](https://img.shields.io/badge/Vite-latest-646CFF?logo=vite&logoColor=white) ![Pinia](https://img.shields.io/badge/Pinia-latest-FFD859?logo=pinia&logoColor=black) ![TailwindCSS](https://img.shields.io/badge/TailwindCSS-3-06B6D4?logo=tailwindcss&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)

[快速开始](#快速开始) · [核心特性](#核心特性) · [运行截图](#运行截图) · [题库对接](#题库对接) · [常见问题](#常见问题)

</div>

> [!WARNING]
> **本项目含有大量 AI 生成的代码。**
> 项目可能存在边界情况未考虑到、以及尚未被探测到的问题。请谨慎使用，并在使用前做好数据备份。
> 如遇到任何问题，欢迎到 [Issues](https://github.com/XiaoLoad/QuestionBankManagementSystem/issues) 提交反馈，你的反馈对项目持续改进非常重要。

---

## 核心特性

* **可视化管理** —— 5 种题型（单选 / 多选 / 判断 / 填空 / 简答）的增删改查、筛选、批量操作、回收站、去重检测，题目支持多图展示。
* **AI 答案校验** —— 接入 OpenAI 兼容服务（DeepSeek、硅基流动、Kimi、豆包等预设），导入冲突时 AI 辅助判断正确答案，支持图片题识别（多模态模型）。
* **刷题练习** —— 选项乱序、自动判题、错题重练、复习模式、进度持久化，移动端适配。
* **多用户与权限** —— JWT 认证，管理员 / 普通用户角色，分类可见性控制，活动日志审计。
* **题库对接** —— 兼容 Yatori 与 OCS 查询接口，本地优先查询 + AI 兜底 + 自动入库，越用题库越全；接口需携带密钥调用，并提供一键停用的总开关。
* **AI 调用日志** —— 统一记录第三方答题与题目解析的 LLM 调用，管理员可按场景/结果检索并回溯原始回复与推理过程。
* **多数据库管理** —— 多个 SQLite 库的切换、上传与备份。
* **便携版一键启动** —— 可打包为免环境 zip，内含 Node 运行时与生产依赖，解压双击即可运行。
* **Docker 部署** —— 一条命令容器化上线。

## 快速开始

### 环境要求

* Node.js >= 18
* yarn（推荐）或 npm

### 安装与运行

```bash
git clone https://github.com/your-username/question-bank-manager.git
cd question-bank-manager

# 安装后端依赖
yarn install

# 安装前端依赖并构建
cd frontend
yarn install
yarn build
cd ..

# 启动服务
yarn start
# 访问 http://localhost:3000
```

也可以一步到位：

```bash
yarn build    # 构建前端 + 启动服务
```

> 默认管理员账号：`admin / admin123`，首次登录后请及时修改密码。

### 便携版打包（免环境一键启动）

面向不会配置环境的用户，可打出一个解压即用的便携包（内含 node.exe、生产依赖、已构建前端与启动脚本）：

```bash
yarn build:web        # 先构建前端
yarn build:portable   # 打包便携版
# 产物：dist-portable/question-bank-manager-portable-vX.Y.Z.zip
```

使用者只需解压后双击「启动.bat」，浏览器自动打开 `http://localhost:3000`，无需安装 Node.js 或任何依赖；关闭命令行窗口即停止服务。注意包内 node.exe 取自打包时的本机 Node 版本，需与 better-sqlite3 预编译二进制的 ABI 匹配（详见 [build-portable.js](scripts/build-portable.js) 头部说明）。

### Docker 部署

```bash
docker compose up -d --build    # 一键启动
docker compose logs -f          # 查看日志
docker compose down             # 停止服务
```

启动后访问 `http://localhost:3000`，详细部署文档见 [DEPLOY.md](docs/DEPLOY.md)。

### 开发模式

```bash
# 一键并行启动前后端（推荐）
yarn dev
# 后端 http://localhost:3000，前端 http://localhost:5173（热更新，日志带【后端】【前端】前缀，Ctrl+C 同时退出）
```

也可以分终端启动：

```bash
# 终端 1：启动后端
yarn start

# 终端 2：前端热更新
cd frontend
yarn dev
# 访问 http://localhost:5173
```

## 目录结构

```text
question-bank-manager/
├── package.json             # 依赖与脚本（yarn dev 开发 / yarn start 生产启动）
├── cliff.toml               # git-cliff 更新日志生成配置
├── CHANGELOG.md             # 版本更新日志（发版时自动生成）
├── Dockerfile / docker-compose.yml   # Docker 部署
├── docs/                    # 文档
│   ├── DEPLOY.md            #   Linux / Docker 部署指南
│   ├── ARCHITECTURE.md      #   架构与数据库结构说明
│   ├── IMPORT-FORMAT.md     #   题库导入格式规范
│   ├── screenshots/         #   运行截图
│   └── images/              #   README 图片资源
├── scripts/                 # 辅助脚本
│   ├── release.js           #   发版（CHANGELOG + 版本号 + tag）
│   ├── migrate-data-dir.js  #   v1 → v2 运行时数据迁移（一次性）
│   └── migrate-blob.js      #   历史数据格式迁移
├── backend/                 # 后端源码
│   ├── server.js            #   Express 入口
│   ├── utils.js             #   通用工具（图片提取、多模态消息构造等）
│   ├── validate.js          #   导入数据校验
│   ├── db-init.js           #   数据库表结构初始化
│   ├── middleware/          #   JWT 认证中间件
│   └── routes/              #   API 路由（15 个模块：题目、分类、AI、对接、刷题等）
├── data/                    # 运行时数据（自动生成，不入库 Git）
│   ├── default.db           #   默认 SQLite 数据库
│   ├── db-config.json       #   多数据库切换配置
│   ├── databases/           #   上传的数据库文件
│   └── tmp-uploads/         #   上传临时文件
└── frontend/                # Vue 3 前端
    └── src/
        ├── views/           #   页面（仪表盘、题目、刷题、数据管理等）
        ├── components/      #   公共组件
        ├── composables/     #   组合式函数
        ├── router/          #   路由
        ├── stores/          #   Pinia 状态管理
        ├── themes/          #   多主题配置
        ├── utils/           #   工具函数
        └── assets/          #   静态资源
```

运行时数据统一存放在 `data/` 目录，可通过 `DATA_DIR` 环境变量自定义位置（Docker 中默认为 `/app/data`），备份时复制该目录即可。

## 功能页面

| 路径 | 页面 | 功能 |
|------|------|------|
| `/` | 仪表盘 | 统计卡片、新增趋势图、分类分布 |
| `/login` | 登录 | 用户登录页面 |
| `/questions` | 题目管理 | 搜索、筛选、增删改查、批量操作 |
| `/questions/:id` | 题目详情 | 完整题目信息、图片展示、AI 校验答案 |
| `/categories` | 分类管理 | 分类的增删改查、分值和备注设置、移动题目 |
| `/quiz` | 刷题 | 选项乱序、自动判题、错题重练 |
| `/data` | 数据管理 | 数据库切换 / 上传 / 备份、导入导出、分类映射、题目去重 |
| `/trash` | 回收站 | 已删除题目、恢复或永久删除 |
| `/ai-settings` | AI 设置 | AI 服务商配置、模型选择 |
| `/external` | 题库对接 | Yatori / OCS 接口配置、接口密钥与总开关、统计和日志 |
| `/site-settings` | 网站设置 | 公告管理、系统配置（管理员） |
| `/users` | 用户管理 | 用户列表、创建、删除、权限控制（管理员） |
| `/activity-logs` | 活动日志 | 用户操作记录查看（管理员） |
| `/about` | 关于 | 项目介绍、技术栈展示、更新日志 |

## 运行截图

<table>
  <tr>
    <td width="50%" align="center"><b>登录页面</b><br><img src="docs/screenshots/login.png" alt="登录页面"/></td>
    <td width="50%" align="center"><b>仪表盘</b><br><img src="docs/screenshots/dashboard.png" alt="仪表盘"/></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>题目管理</b><br><img src="docs/screenshots/admin-questions.png" alt="题目管理"/></td>
    <td width="50%" align="center"><b>题目详情（AI 解析）</b><br><img src="docs/screenshots/question-detail-ai.png" alt="题目详情 AI 解析"/></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>分类管理</b><br><img src="docs/screenshots/categories.png" alt="分类管理"/></td>
    <td width="50%" align="center"><b>数据管理</b><br><img src="docs/screenshots/admin-data.png" alt="数据管理"/></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>用户管理</b><br><img src="docs/screenshots/admin-users.png" alt="用户管理"/></td>
    <td width="50%" align="center"><b>AI 设置</b><br><img src="docs/screenshots/admin-ai-settings.png" alt="AI 设置"/></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>题库对接</b><br><img src="docs/screenshots/external-api.png" alt="题库对接"/></td>
    <td width="50%" align="center"><b>刷题页面</b><br><img src="docs/screenshots/quiz.png" alt="刷题页面"/></td>
  </tr>
  <tr>
    <td width="50%" align="center"><b>刷题过程</b><br><img src="docs/screenshots/quiz-in-progress.png" alt="刷题过程"/></td>
    <td width="50%" align="center"><b>AI 分析结果</b><br><img src="docs/screenshots/ai-analysis.png" alt="AI 分析结果"/></td>
  </tr>
</table>

## 题库对接

对接接口需要携带**接口密钥**：在「题库对接」页的「接口安全」卡片中可查看和复制密钥，页面上的接入地址与配置示例已自动填入密钥，直接复制即可；也可用 `X-API-Key` 或 `Authorization: Bearer` 请求头携带。需要临时停用时，关闭该卡片的总开关即可。

### Yatori 配置

在 yatori-go-console 的 `config.yml` 中配置：

```yaml
apiQueSetting:
  url: "http://localhost:3000/api/external/yatori?token=<接口密钥>"
```

### OCS 配置

在 OCS 网课助手中添加自定义题库配置：

```json
[{
  "name": "题库管理系统",
  "homepage": "http://localhost:3000",
  "url": "http://localhost:3000/api/external/ocs",
  "method": "get",
  "type": "GM_xmlhttpRequest",
  "contentType": "json",
  "data": { "token": "<接口密钥>", "title": "${title}", "type": "${type}", "options": "${options}" },
  "handler": "return (res) => res.code === 1 ? [res.question, res.answer] : [res.msg, undefined]"
}]
```

> `type: "GM_xmlhttpRequest"` 走油猴特权 API 发请求，可绕过学习页面上的跨域与混合内容拦截——使用默认 `fetch` 时，HTTPS 页面请求本系统的 HTTP 地址会报 `TypeError: Failed to fetch`。

对接后的查询流程：本地题库优先，未命中时由 AI 兜底作答并自动入库，逐步扩充题库。

## 与 yatori-go-quesbank 的兼容性

* 直接读写 yatori-go-quesbank 的 `default.db` 数据库
* yatori 的 `AutoMigrate` 只处理 `data_questions` 表，不会影响本项目新增的表
* MD5 算法已对齐，题目去重逻辑一致
* 本项目新增的 `category`、`images` 列和索引对 yatori 透明，不影响其正常运行

## 技术栈

| 层级 | 技术 |
|------|------|
| 后端 | Node.js + Express + better-sqlite3 + multer + JWT + bcryptjs |
| 前端 | Vue 3 + Vite + Vue Router 4 + Pinia + TailwindCSS + Chart.js |
| 数据库 | SQLite 3.x（WAL 模式） |
| 设计风格 | Notion Design |
| 部署 | Docker + Docker Compose（可选） |

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3000` | 服务监听端口 |
| `JWT_SECRET` | `change-me-in-production` | JWT 签名密钥，**生产环境务必修改** |
| `DATA_DIR` | 项目根目录 | 数据存储目录（Docker 环境默认 `/app/data`） |

## 常见问题

**项目稳定吗？**本项目含有大量 AI 生成的代码，可能存在边界情况未考虑到、以及尚未被探测到的问题（详见文首[提示](#题库管理系统)）。建议使用前备份数据；遇到问题请到 [Issues](https://github.com/XiaoLoad/QuestionBankManagementSystem/issues) 反馈。

**默认账号是什么？**`admin / admin123`。生产环境请修改密码，并通过 `JWT_SECRET` 环境变量更换签名密钥。

**普通用户能做什么？**可查看仪表盘、题目和分类；管理员可管理包括用户、数据库、网站设置在内的全部功能，并通过分类可见性控制普通用户可访问的题库范围。

**启动时报 better-sqlite3 找不到 bindings 文件？**Node 版本太新而依赖里的 better-sqlite3 过旧（如 Node 24 搭配 v11）会导致预编译二进制缺失。确保使用 v12 及以上版本（`package.json` 已内置），重新 `yarn install` 即可。

**端口被占用？**自定义端口启动：`PORT=8080 node backend/server.js`。

**导入 JSON 会重复吗？**不会，导入时自动去重（含回收站检测），冲突可选择性覆盖或跳过，也可映射到已有本地分类。

## 参与开发

```bash
yarn install                      # 安装后端依赖
cd frontend && yarn install       # 安装前端依赖
yarn build                        # 构建前端
yarn start                        # 启动服务

yarn release:patch|minor|major    # 发版（自动更新 CHANGELOG 并打 tag）
```

提交信息遵循约定式提交（`feat` / `fix` / `ui` / `docs` / `refactor` / `chore`），CHANGELOG 由 [git-cliff](https://github.com/orhun/git-cliff) 自动生成。

提交代码前请确认已通过基本验证；由于项目大量代码由 AI 生成，欢迎在 [Issues](https://github.com/XiaoLoad/QuestionBankManagementSystem/issues) 反馈复现步骤清晰的缺陷。

## 更新日志

见 [CHANGELOG.md](CHANGELOG.md)（基于提交记录自动生成，由 `yarn release` 驱动）。

## License

MIT
