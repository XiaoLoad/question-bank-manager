<template>
  <div>
    <PageHeader
      eyebrow="系统观测"
      eyebrow-en="LLM LOGS"
      title="AI 调用日志"
      description="统一记录第三方答题与题目解析的每一次 AI 调用，可回溯原始回复与推理过程。"
    >
      <template #actions>
        <button @click="loadLogs" class="btn-secondary text-sm">刷新</button>
        <button v-if="total > 0" @click="handleClear(30)" class="btn-secondary text-sm">清理 30 天前</button>
        <button v-if="total > 0" @click="handleClear(0)" class="btn-danger text-sm flex items-center gap-1.5">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 011 1v3M4 7h16" />
          </svg>
          清空日志
        </button>
      </template>
    </PageHeader>

    <!-- Stats Cards -->
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mb-4 sm:mb-6">
      <div class="card p-3 sm:p-4">
        <p class="text-xs text-notion-muted dark:text-notion-muted-dark">调用总数</p>
        <p class="text-xl sm:text-2xl font-bold text-notion-text dark:text-notion-text-dark mt-1">{{ total }}</p>
      </div>
      <div class="card p-3 sm:p-4">
        <p class="text-xs text-notion-muted dark:text-notion-muted-dark">AI 调用</p>
        <p class="text-xl sm:text-2xl font-bold text-purple-600 dark:text-purple-400 mt-1">{{ aiCount }}</p>
      </div>
      <div class="card p-3 sm:p-4">
        <p class="text-xs text-notion-muted dark:text-notion-muted-dark">本地命中</p>
        <p class="text-xl sm:text-2xl font-bold text-green-600 dark:text-green-400 mt-1">{{ localCount }}</p>
      </div>
      <div class="card p-3 sm:p-4">
        <p class="text-xs text-notion-muted dark:text-notion-muted-dark">未找到</p>
        <p class="text-xl sm:text-2xl font-bold text-red-600 dark:text-red-400 mt-1">{{ missCount }}</p>
      </div>
    </div>

    <!-- Filters -->
    <div class="card p-3 sm:p-4 mb-3 sm:mb-4">
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-for="s in sceneFilters"
          :key="s.value"
          @click="filter.scene = s.value; resetAndLoad()"
          :class="['px-3 py-1.5 text-xs rounded-btn border transition-colors', filter.scene === s.value ? 'border-notion-accent dark:border-notion-accent-dark bg-notion-accent/10 dark:bg-notion-accent-dark/15 text-notion-accent dark:text-notion-accent-dark' : 'border-notion-border dark:border-notion-border-dark text-notion-muted dark:text-notion-muted-dark hover:bg-gray-100 dark:hover:bg-gray-800']"
        >{{ s.label }}</button>
        <span class="w-px h-4 bg-notion-border dark:bg-notion-border-dark mx-1"></span>
        <button
          v-for="r in resultFilters"
          :key="r.value"
          @click="filter.result = r.value; resetAndLoad()"
          :class="['px-3 py-1.5 text-xs rounded-btn border transition-colors', filter.result === r.value ? 'border-notion-accent dark:border-notion-accent-dark bg-notion-accent/10 dark:bg-notion-accent-dark/15 text-notion-accent dark:text-notion-accent-dark' : 'border-notion-border dark:border-notion-border-dark text-notion-muted dark:text-notion-muted-dark hover:bg-gray-100 dark:hover:bg-gray-800']"
        >{{ r.label }}</button>
        <input
          v-model="filter.keyword"
          @keyup.enter="resetAndLoad()"
          type="text"
          placeholder="搜索题目 / 答案…"
          class="input-field ml-auto w-auto sm:w-48 !py-1.5 !text-xs"
        />
      </div>
    </div>

    <!-- 列表卡片：固定高度滚动 + 分页常驻底部 -->
    <div class="card p-0 overflow-hidden">
      <!-- 滚动区 -->
      <div class="divide-y divide-notion-border dark:divide-notion-border-dark overflow-y-auto" :style="{ height: listHeight }">
        <div v-if="loading && rows.length === 0" class="flex items-center justify-center py-20">
          <div class="w-8 h-8 border-2 border-notion-accent/30 border-t-notion-accent rounded-full animate-spin" />
        </div>
        <div v-else-if="rows.length === 0" class="text-center py-12">
          <svg class="w-10 h-10 sm:w-12 sm:h-12 mx-auto text-notion-muted dark:text-notion-muted-dark mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
          <p class="text-sm text-notion-muted dark:text-notion-muted-dark">暂无调用记录</p>
        </div>
        <button
          v-for="row in rows"
          :key="row.id"
          @click="openDetail(row)"
          class="group w-full text-left px-3 sm:px-4 py-3 sm:py-3.5 hover:bg-notion-surface/50 dark:hover:bg-notion-surface-dark/50 transition-colors flex items-start gap-3"
        >
          <!-- 状态图标：语义色浅底圆角方块 -->
          <span :class="['flex-shrink-0 w-9 h-9 rounded-lg flex items-center justify-center', iconClass(row)]">
            <svg v-if="row.result === 'ai' || row.result === 'success'" class="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"/>
            </svg>
            <svg v-else-if="row.result === 'local'" class="w-4 h-4 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" />
            </svg>
            <svg v-else-if="row.result === 'not_found'" class="w-4 h-4 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
            <svg v-else class="w-4 h-4 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </span>

          <!-- 主体 -->
          <span class="flex-1 min-w-0">
            <!-- 第一行：场景标签 + 时间 -->
            <span class="flex items-center gap-2 mb-1.5">
              <span :class="['inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium', sceneTagClass(row.scene)]">{{ sceneLabel[row.scene] || row.scene }}</span>
              <span class="text-[10px] text-notion-muted dark:text-notion-muted-dark ml-auto whitespace-nowrap">{{ formatDate(row.created_at, 'datetime') }}</span>
            </span>

            <!-- 第二行：题目 -->
            <span class="block text-sm text-notion-text dark:text-notion-text-dark truncate mb-2">{{ compact(row.content, 96) || '（无题目）' }}</span>

            <!-- 第三行：状态点 + 发起人 + 模型 + 耗时 -->
            <span class="flex items-center gap-2 flex-wrap">
              <span class="inline-flex items-center gap-1.5">
                <span :class="['w-1.5 h-1.5 rounded-full flex-shrink-0', resultDotClass(row.result)]"></span>
                <span :class="['text-[11px] font-medium', resultTextClass(row.result)]">{{ resultLabel[row.result] || row.result }}</span>
              </span>
              <span v-if="row.caller" class="inline-flex items-center gap-1 text-[11px] text-notion-muted dark:text-notion-muted-dark">
                <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                {{ row.caller }}
              </span>
              <span v-if="row.model" class="text-[10px] text-notion-muted dark:text-notion-muted-dark truncate max-w-[140px]">{{ row.model }}</span>
              <span class="ml-auto text-[11px] text-notion-muted dark:text-notion-muted-dark font-mono whitespace-nowrap">{{ formatCost(row.cost_ms) }}</span>
            </span>
          </span>

          <!-- 箭头：hover 显现 -->
          <svg class="w-4 h-4 flex-shrink-0 text-notion-muted mt-2 opacity-0 group-hover:opacity-100 transition-opacity" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      <!-- 分页：常驻底部 -->
      <!-- 分页：复用项目统一的 PaginationBar -->
      <PaginationBar
        :page="page"
        :totalPages="totalPages"
        :total="total"
        :pageSize="pageSize"
        :paginationRange="paginationRange"
        @goToPage="goToPage"
        @update:pageSize="(v) => { pageSize = v; resetAndLoad() }"
      />
    </div>

    <!-- 详情抽屉 -->
    <Transition name="drawer">
      <div v-if="detail" class="fixed inset-0 z-50 flex justify-end" @click.self="closeDetail">
        <div class="w-full max-w-xl h-full bg-notion-surface border-l border-notion-border dark:border-notion-border-dark shadow-2xl flex flex-col">
          <!-- 抽屉头 -->
          <div class="flex items-start justify-between gap-4 px-5 sm:px-6 py-5 border-b border-notion-border dark:border-notion-border-dark">
            <div class="min-w-0">
              <div class="flex items-center gap-2 mb-2">
                <span class="badge badge-type">{{ sceneLabel[detail.scene] || detail.scene }}</span>
                <span class="badge" :class="resultBadgeClass(detail.result)">{{ resultLabel[detail.result] || detail.result }}</span>
              </div>
              <h2 class="text-base font-semibold text-notion-text dark:text-notion-text-dark leading-snug break-words">
                {{ compact(detail.content, 160) || '调用详情' }}
              </h2>
              <p class="mt-1.5 text-[10px] text-notion-muted dark:text-notion-muted-dark font-mono">
                {{ formatDate(detail.created_at, 'datetime') }} · {{ detail.model || '模型未记录' }}
              </p>
            </div>
            <button @click="closeDetail" class="flex-shrink-0 w-8 h-8 rounded-btn border border-notion-border dark:border-notion-border-dark text-notion-muted hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors flex items-center justify-center" aria-label="关闭详情">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <!-- 元信息 -->
          <div class="grid grid-cols-2 gap-3 px-5 sm:px-6 py-4 border-b border-notion-border dark:border-notion-border-dark">
            <div>
              <p class="text-[10px] text-notion-muted dark:text-notion-muted-dark">调用方</p>
              <p class="text-sm text-notion-text dark:text-notion-text-dark mt-0.5 break-all">{{ detail.caller || '—' }}</p>
            </div>
            <div>
              <p class="text-[10px] text-notion-muted dark:text-notion-muted-dark">耗时</p>
              <p class="text-sm text-notion-text dark:text-notion-text-dark mt-0.5 font-mono">{{ formatCost(detail.cost_ms) }}</p>
            </div>
          </div>

          <!-- 抽屉内容 -->
          <div class="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
            <section>
              <h3 class="text-xs font-medium text-notion-text dark:text-notion-text-dark mb-2">最终答案 / 解析</h3>
              <pre class="text-xs text-notion-text dark:text-notion-text-dark bg-notion-bg dark:bg-notion-bg-dark border border-notion-border dark:border-notion-border-dark rounded-btn p-3 whitespace-pre-wrap break-words max-h-52 overflow-y-auto">{{ prettyAnswer(detail.answer) }}</pre>
            </section>

            <section>
              <h3 class="text-xs font-medium text-purple-600 dark:text-purple-400 mb-2">推理过程 / 思考链</h3>
              <pre :class="['text-xs rounded-btn p-3 whitespace-pre-wrap break-words max-h-80 overflow-y-auto', detail.reasoning ? 'text-notion-text dark:text-notion-text-dark bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800/40' : 'text-notion-muted dark:text-notion-muted-dark bg-notion-bg dark:bg-notion-bg-dark border border-notion-border dark:border-notion-border-dark']">{{ detail.reasoning || '本次响应未包含推理过程' }}</pre>
            </section>

            <section>
              <h3 class="text-xs font-medium text-notion-text dark:text-notion-text-dark mb-2">LLM 原始回复</h3>
              <pre class="text-xs text-notion-muted dark:text-notion-muted-dark bg-notion-bg dark:bg-notion-bg-dark border border-notion-border dark:border-notion-border-dark rounded-btn p-3 whitespace-pre-wrap break-words max-h-52 overflow-y-auto font-mono">{{ detail.raw_response || '该记录未保存原始回复（历史记录或非 AI 调用）' }}</pre>
            </section>

            <section>
              <h3 class="text-xs font-medium text-notion-text dark:text-notion-text-dark mb-2">题目全文</h3>
              <pre class="text-xs text-notion-muted dark:text-notion-muted-dark bg-notion-bg dark:bg-notion-bg-dark border border-notion-border dark:border-notion-border-dark rounded-btn p-3 whitespace-pre-wrap break-words max-h-52 overflow-y-auto">{{ detail.content || '（无）' }}</pre>
            </section>
          </div>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import PageHeader from '@/components/PageHeader.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import { usePagination } from '@/composables/usePagination'
import { useApi } from '@/composables/useApi'
import { useToastStore } from '@/stores/toast'
import { useConfirmStore } from '@/stores/confirm'
import { formatDate } from '@/composables/utils'

defineOptions({ name: 'AiLogs' })

const api = useApi()
const toast = useToastStore()
const confirmDialog = useConfirmStore()

const rows = ref([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const loading = ref(false)
const filter = reactive({ scene: '', result: '', keyword: '' })
const detail = ref(null)

const sceneFilters = [
  { value: '', label: '全部' },
  { value: 'external_yatori', label: 'Yatori' },
  { value: 'external_ocs', label: 'OCS' },
  { value: 'analyze', label: '题目解析' },
  { value: 'analyze_stream', label: '流式解析' },
]
const resultFilters = [
  { value: '', label: '全部结果' },
  { value: 'local', label: '本地' },
  { value: 'ai', label: 'AI' },
  { value: 'not_found', label: '未找到' },
  { value: 'success', label: '成功' },
]
const sceneLabel = {
  external_yatori: 'Yatori', external_ocs: 'OCS',
  analyze: '题目解析', analyze_stream: '流式解析',
}
const resultLabel = {
  local: '本地命中', ai: 'AI', not_found: '未找到', success: '成功', error: '错误', unknown: '未知',
}

// 列表固定高度：随视口收缩，但不低于 360px、不高于 720px
const listHeight = 'clamp(360px, calc(100vh - 380px), 720px)'

const aiCount = computed(() => rows.value.filter(r => r.result === 'ai' || r.result === 'success').length)
const localCount = computed(() => rows.value.filter(r => r.result === 'local').length)
const missCount = computed(() => rows.value.filter(r => r.result === 'not_found').length)
const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))

// 复用项目统一分页逻辑（与题目管理等页面一致）
const { paginationRange, goToPage } = usePagination(
  () => page.value,
  totalPages,
  (p) => { page.value = p; loadLogs() }
)

async function loadLogs() {
  loading.value = true
  try {
    const params = { page: page.value, pageSize: pageSize.value }
    if (filter.scene) params.scene = filter.scene
    if (filter.result) params.result = filter.result
    if (filter.keyword) params.keyword = filter.keyword
    const data = await api.getAiLogs(params)
    rows.value = data.rows || []
    total.value = data.total || 0
  } catch {} finally {
    loading.value = false
  }
}

function resetAndLoad() {
  page.value = 1
  loadLogs()
}
function openDetail(row) {
  detail.value = row
}
function closeDetail() {
  detail.value = null
}
function onKeydown(e) {
  if (e.key === 'Escape') closeDetail()
}

function compact(str, len = 90) {
  if (!str) return ''
  const one = String(str).replace(/\s+/g, ' ').trim()
  return one.length > len ? `${one.slice(0, len)}…` : one
}
function formatCost(ms) {
  const n = Number(Number(ms) || 0)
  return n < 1000 ? `${Math.round(n)} ms` : `${(n / 1000).toFixed(1)} s`
}
function prettyAnswer(str) {
  if (!str) return '（无）'
  try {
    const parsed = JSON.parse(str)
    if (Array.isArray(parsed)) return parsed.join('\n')
    if (parsed && typeof parsed === 'object') {
      const parts = []
      if (parsed.analysis) parts.push(`解析：${parsed.analysis}`)
      if (parsed.answer) parts.push(`答案：${Array.isArray(parsed.answer) ? parsed.answer.join('、') : parsed.answer}`)
      return parts.length ? parts.join('\n') : str
    }
    return String(parsed)
  } catch { return str }
}
function iconClass(row) {
  if (row.result === 'ai' || row.result === 'success') return 'bg-purple-100 dark:bg-purple-900/30'
  if (row.result === 'local') return 'bg-green-100 dark:bg-green-900/30'
  if (row.result === 'not_found') return 'bg-red-100 dark:bg-red-900/30'
  return 'bg-blue-100 dark:bg-blue-900/30'
}
function resultBadgeClass(result) {
  if (result === 'local' || result === 'success') return 'badge-category text-green-600 dark:text-green-400'
  if (result === 'ai') return 'badge-type'
  if (result === 'not_found') return 'badge-category text-red-600 dark:text-red-400'
  return 'badge-category'
}
// 列表行轻量状态：场景小标签 + 状态点与文字（避免 badge 堆叠）
function sceneTagClass(scene) {
  if (scene === 'external_yatori') return 'bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400'
  if (scene === 'external_ocs') return 'bg-violet-50 dark:bg-violet-900/20 text-violet-600 dark:text-violet-400'
  if (scene === 'analyze' || scene === 'analyze_stream') return 'bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400'
  return 'bg-notion-bg dark:bg-notion-bg-dark text-notion-muted dark:text-notion-muted-dark'
}
function resultDotClass(result) {
  if (result === 'local' || result === 'success') return 'bg-green-500'
  if (result === 'ai') return 'bg-purple-500'
  if (result === 'not_found') return 'bg-red-500'
  return 'bg-notion-muted'
}
function resultTextClass(result) {
  if (result === 'local' || result === 'success') return 'text-green-600 dark:text-green-400'
  if (result === 'ai') return 'text-purple-600 dark:text-purple-400'
  if (result === 'not_found') return 'text-red-600 dark:text-red-400'
  return 'text-notion-muted dark:text-notion-muted-dark'
}

async function handleClear(days) {
  const ok = await confirmDialog.show({
    title: days === 0 ? '清空全部日志' : '清理 30 天前的日志',
    message: days === 0 ? '确定清空所有 AI 调用日志吗？此操作不可恢复。' : '确定清理 30 天前的日志吗？此操作不可恢复。',
    confirmText: '确定', cancelText: '取消', danger: true,
  })
  if (!ok) return
  try {
    const result = await api.clearAiLogs(days)
    toast.success(result.message || '操作成功')
    await loadLogs()
  } catch {}
}

watch(detail, (val) => { document.body.style.overflow = val ? 'hidden' : '' })
onMounted(() => {
  loadLogs()
  window.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = ''
})
</script>

<style scoped>
/* 抽屉进出动画（Tailwind 无法表达 Vue Transition 的进场/离场类，仅此处保留） */
.drawer-enter-active, .drawer-leave-active { transition: opacity .2s ease; }
.drawer-enter-active > div, .drawer-leave-active > div { transition: transform .25s cubic-bezier(.22,.61,.36,1); }
.drawer-enter-from, .drawer-leave-to { opacity: 0; }
.drawer-enter-from > div, .drawer-leave-to > div { transform: translateX(100%); }
@media (prefers-reduced-motion: reduce) {
  .drawer-enter-active, .drawer-leave-active,
  .drawer-enter-active > div, .drawer-leave-active > div { transition: none; }
}
</style>
