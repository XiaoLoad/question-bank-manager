<script setup>
import { ref, reactive, onMounted, onBeforeUnmount, onActivated, watch, computed, nextTick } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useApi } from '@/composables/useApi'
import { useAuthStore } from '@/stores/auth'
import { useToastStore } from '@/stores/toast'
import { useConfirmStore } from '@/stores/confirm'
import { useTrashStore } from '@/stores/trash'
import { QUESTION_TYPES, TYPE_COLORS } from '@/composables/constants'
import { formatDate, highlightText } from '@/composables/utils'
import { usePagination } from '@/composables/usePagination'
import { useSelection } from '@/composables/useSelection'
import { useDebounceSearch } from '@/composables/useDebounceSearch'
import { useListSwitch } from '@/composables/useListSwitch'
import gsap from 'gsap'
import QuestionFormModal from '@/components/QuestionFormModal.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import SearchInput from '@/components/SearchInput.vue'
import Skeleton from '@/components/Skeleton.vue'
import SearchableSelect from '@/components/SearchableSelect.vue'
import PageHeader from '@/components/PageHeader.vue'
import { useQuestionsPageStore } from '@/stores/questionsPage'

defineOptions({ name: 'Questions' })

const api = useApi()
const authStore = useAuthStore()
const router = useRouter()
const route = useRoute()
const toast = useToastStore()
const confirm = useConfirmStore()
const trashStore = useTrashStore()
const questionsPageStore = useQuestionsPageStore()

// State
const questions = ref([])
const categories = ref([])
const total = ref(0)
const totalPages = ref(0)
const loading = ref(true)
const showForm = ref(false)
const editingQuestion = ref(null)
const batchDeleting = ref(false)
const batchCategoryLoading = ref(false)
const batchError = ref('')
const filtersExpanded = ref(false)

const filters = reactive({
  search: '',
  type: '',
  category: '',
  sort: 'desc',
  dateFrom: '',
  dateTo: '',
  page: 1,
  pageSize: 20,
})

/* 题型只有 5 项、排序 2 项，都是固定短列表 —— 不需要模糊搜索 */
const typeOptions = QUESTION_TYPES.map(t => ({ label: t, value: t }))
const SORT_OPTIONS = [
  { label: '最新优先', value: 'desc' },
  { label: '最早优先', value: 'asc' },
]

// FIX #8: Use array-based selection composable
const { selectedIds, allSelected: isAllSelected, toggleSelect, toggleSelectAll: doToggleSelectAll, clearSelection } = useSelection()

const allSelected = computed(() => isAllSelected(questions.value))

function toggleSelectAll() {
  doToggleSelectAll(questions.value)
}

// FIX #4: Use shared pagination composable
const { paginationRange, goToPage } = usePagination(
  () => filters.page,
  totalPages,
  (p) => { filters.page = p; loadQuestions() }
)

// FIX #4: Use shared debounce search composable
useDebounceSearch(filters, loadQuestions)

// Load data
async function loadQuestions() {
  loading.value = true
  try {
    const data = await api.getQuestions(filters)
    questions.value = data.items
    total.value = data.total
    totalPages.value = data.totalPages
    clearSelection()
  } catch (e) {
    // handled by useApi
  } finally {
    loading.value = false
  }
}

async function loadCategories() {
  try {
    categories.value = await api.getCategories()
  } catch (e) {
    // handled
  }
}

const categoryScoreMap = computed(() => {
  const map = {}
  for (const c of categories.value) {
    if (c.score !== null && c.score !== undefined) {
      map[c.name] = c.score
    }
  }
  return map
})

// 把路由 query 里的分类写入筛选条件，返回是否真的发生了变化。
// 组件被 KeepAlive 缓存，从分类页再次进入只触发 onActivated 而非
// onMounted，因此 query 变化要单独监听，否则跳转后不会自动筛选。
function syncCategoryFromQuery() {
  const cat = route.query.category
  if (!cat || filters.category === cat) return false
  filters.category = cat
  filters.page = 1
  return true
}

// 幂等：已应用过同一分类则不重复请求
function reloadByCategoryQuery() {
  if (syncCategoryFromQuery()) loadQuestions()
}

onMounted(() => {
  // Restore saved state if returning from detail page
  const saved = questionsPageStore.restore()
  if (saved) {
    Object.assign(filters, saved.filters)
  }
  // Apply category from route query (e.g. from Categories page click)
  syncCategoryFromQuery()
  loadQuestions()
  loadCategories()

  // Refresh trash count on mount (admin only)
  if (authStore.isAdmin) {
    api.getTrashCount().then(d => trashStore.setCount(d.count || 0)).catch(() => {})
  }
})

// KeepAlive 缓存命中时组件不会重新挂载：onActivated 覆盖再次进入，
// watch 覆盖停留在本页时 query 变化，两者都靠上面的幂等判断去重
onActivated(reloadByCategoryQuery)
watch(() => route.query.category, reloadByCategoryQuery)

// Filter changes
function onFilterChange() {
  filters.page = 1
  loadQuestions()
}

// CRUD
function addQuestion() {
  editingQuestion.value = null
  showForm.value = true
}

function editQuestion(q) {
  editingQuestion.value = { ...q }
  showForm.value = true
}

async function handleFormSubmit(formData) {
  try {
    if (editingQuestion.value) {
      await api.updateQuestion(editingQuestion.value.id, formData)
      toast.success('更新成功')
    } else {
      await api.createQuestion(formData)
      toast.success('添加成功')
    }
    showForm.value = false
    loadQuestions()
  } catch (err) {
    if (err.status === 409 && err.data?.error === 'duplicate') {
      const ok = await confirm.show({
        title: '题目重复',
        message: '该题目已存在，是否强制添加？',
        confirmText: '强制添加',
        danger: true,
      })
      if (ok) {
        try {
          if (editingQuestion.value) {
            await api.updateQuestion(editingQuestion.value.id, { ...formData, force: true })
            toast.success('更新成功')
          } else {
            await api.createQuestion({ ...formData, force: true })
            toast.success('添加成功')
          }
          showForm.value = false
          loadQuestions()
        } catch (e) {
          // handled
        }
      }
    }
  }
}

async function deleteQuestion(q) {
  const ok = await confirm.show({
    title: '删除题目',
    message: `确定要删除「${q.content.slice(0, 50)}」吗？将移至回收站，可在回收站恢复。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  try {
    await api.deleteQuestion(q.id)
    trashStore.increment(1)
    toast.success('已移至回收站')
    loadQuestions()
  } catch (e) {
    // handled
  }
}

async function batchDelete() {
  if (selectedIds.value.length === 0) {
    toast.error('请先选择要删除的题目')
    return
  }
  const ok = await confirm.show({
    title: '批量删除',
    message: `确定要删除选中的 ${selectedIds.value.length} 道题目吗？将移至回收站，可在回收站恢复。`,
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  batchDeleting.value = true
  try {
    const _cnt = selectedIds.value.length
    await api.batchDelete({ ids: selectedIds.value })
    trashStore.increment(_cnt)
    toast.success(`已将 ${selectedIds.value.length} 道题目移至回收站`)
    loadQuestions()
  } catch (e) {
    batchError.value = '批量删除失败，请检查网络后重试'
  } finally {
    batchDeleting.value = false
  }
}

const batchCategoryValue = ref('')
async function batchUpdateCategory() {
  if (selectedIds.value.length === 0) {
    toast.error('请先选择要修改的题目')
    return
  }
  if (!batchCategoryValue.value) {
    toast.error('请选择分类')
    return
  }
  batchCategoryLoading.value = true
  try {
    await api.batchCategory({
      ids: selectedIds.value,
      category: batchCategoryValue.value,
    })
    toast.success('分类修改成功')
    loadQuestions()
  } catch (e) {
    batchError.value = '分类修改失败，请检查网络后重试'
  } finally {
    batchCategoryLoading.value = false
  }
}

function savePageState() {
  questionsPageStore.save({ filters: { ...filters } })
}

function highlight(text) {
  return highlightText(text, filters.search)
}

// 检查是否有活跃的筛选条件
const hasActiveFilters = computed(() => {
  return filters.type || filters.category || filters.dateFrom || filters.dateTo
})

// 滚动联动布局：
// 整页在滚动容器（AppLayout 的 main）内滚动，header 与筛选卡片随页面滚出。
// 列表卡片采用"固定可视高度"：高度 = 滚动容器可视高度 - 底部留白，
// 列表数据在卡片内部滚动，分页组件固定在卡片底部。
// 因此当页面滚动到筛选卡片恰好完全滚出视口时，列表卡片（含分页）恰好完整显示。
// 实现方式：仅设置 height 一个属性，配合 ResizeObserver 实时测量，
// 避免滚动监听中反复改样式造成布局抖动。
const filterCardRef = ref(null)
const listCardRef = ref(null)
const listHeight = ref(0)
let resizeObserver = null

// 向上查找可滚动祖先（overflow-y: auto/scroll）
function getScrollParent(el) {
  let p = el?.parentElement
  while (p) {
    const style = window.getComputedStyle(p)
    if (/(auto|scroll)/.test(style.overflowY)) return p
    p = p.parentElement
  }
  return null
}

function updateListHeight() {
  const scroller = filterCardRef.value ? getScrollParent(filterCardRef.value) : null
  if (!scroller) return
  // 减去列表卡片自身的下边距与额外预留高度，让可视区域略小于滚动容器，
  // 滚过搜索卡片后不需要再滚动即完整显示列表与分页
  const marginBottom = 96
  listHeight.value = Math.max(0, Math.round(scroller.clientHeight - marginBottom))
}

function bindFilterCardObserver() {
  nextTick(() => {
    if (!filterCardRef.value || !('ResizeObserver' in window)) return
    resizeObserver?.disconnect()
    resizeObserver = new ResizeObserver(updateListHeight)
    resizeObserver.observe(filterCardRef.value)
    const scroller = getScrollParent(filterCardRef.value)
    if (scroller) resizeObserver.observe(scroller)
    updateListHeight()
  })
}

onMounted(bindFilterCardObserver)
onActivated(bindFilterCardObserver)
onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})

// 筛选区展开/折叠（移动端）后，下一帧重新测量卡片与滚动容器
// 移动/平板端筛选区用 GSAP 高度动画平滑展开收起（lg 常显不受影响）
const filterPanelRef = ref(null)
const panelAnimating = ref(false)
let filterExpandTween = null

// 收起动画期间保持元素显示（panelAnimating），动画结束后才隐藏
const filterPanelClass = computed(() => (
  filtersExpanded.value || panelAnimating.value ? 'block' : 'hidden lg:block'
))

function animateFilterPanel(expand) {
  const el = filterPanelRef.value
  if (!el) return
  // lg 及以上面板常显，不做动画
  if (window.matchMedia('(min-width: 1024px)').matches) return
  filterExpandTween?.kill()
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  panelAnimating.value = !expand
  if (expand) {
    filterExpandTween = gsap.fromTo(el,
      { height: 0, opacity: 0, overflow: 'hidden' },
      { height: 'auto', opacity: 1, duration: 0.35, ease: 'power3.out', onComplete: () => {
        panelAnimating.value = false
        gsap.set(el, { clearProps: 'height,opacity,overflow' })
      } }
    )
  } else {
    filterExpandTween = gsap.fromTo(el,
      { height: el.scrollHeight, opacity: 1, overflow: 'hidden' },
      { height: 0, opacity: 0, duration: 0.3, ease: 'power3.in', onComplete: () => {
        panelAnimating.value = false
        gsap.set(el, { clearProps: 'all' })
      } }
    )
  }
}

watch(filtersExpanded, (nv) => {
  animateFilterPanel(nv)
  nextTick(() => requestAnimationFrame(updateListHeight))
})

// 分页/筛选切换时，列表行以方向感知的 stagger 动画滑入（替代闪烁式替换）
useListSwitch(questions, listCardRef, () => filters.page, {
  rowSelector: 'tbody tr, .divide-y > *',
  ready: () => !loading.value && questions.value.length > 0,
})

// 高度仅桌面端（lg）生效：移动端/平板列表随页面自然延伸，固定高度会裁掉内容与分页
const listCardStyle = computed(() => (
  listHeight.value > 0 ? { '--list-h': `${listHeight.value}px` } : {}
))
</script>

<template>
  <div class="flex flex-col">
    <PageHeader
      class="flex-shrink-0"
      eyebrow="题库维护"
      eyebrow-en="QUESTIONS"
      title="题目管理"
      :description="`共 ${total} 道题目`"
    >
      <template v-if="authStore.isAdmin" #actions>
        <button @click="addQuestion" class="btn-primary text-sm">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/>
          </svg>
          添加题目
        </button>
      </template>
    </PageHeader>

    <!-- Filters -->
    <div ref="filterCardRef" class="flex-shrink-0 card mb-3 sm:mb-4 p-3 sm:p-6">
      <!-- 搜索框始终显示 -->
      <div class="flex items-center gap-2">
        <div class="flex-1">
          <SearchInput v-model="filters.search" />
        </div>
        <button
          @click="filtersExpanded = !filtersExpanded"
          class="lg:hidden p-2 rounded-btn border border-notion-border dark:border-notion-border-dark text-notion-muted dark:text-notion-muted-dark hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors relative min-h-[44px] min-w-[44px] flex items-center justify-center"
          :class="hasActiveFilters ? 'border-notion-accent dark:border-notion-accent-dark' : ''"
        >
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
          </svg>
          <span v-if="hasActiveFilters" class="absolute -top-1 -right-1 w-2 h-2 bg-notion-accent dark:bg-notion-accent-dark rounded-full"></span>
        </button>
      </div>

      <!-- 其他筛选条件：移动端可折叠（带高度动画），≥1024px 始终显示 -->
      <div ref="filterPanelRef" :class="['mt-3', filterPanelClass]">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div>
            <label class="block text-xs font-medium text-notion-muted dark:text-notion-muted-dark mb-1.5">题型</label>
            <SearchableSelect
              :modelValue="filters.type"
              @update:modelValue="(v) => { filters.type = v; onFilterChange() }"
              :options="typeOptions"
              :searchable="false"
              allLabel="全部"
              placeholder="全部"
              ariaLabel="题型"
            />
          </div>
          <div>
            <label class="block text-xs font-medium text-notion-muted dark:text-notion-muted-dark mb-1.5">分类</label>
            <SearchableSelect
              :modelValue="filters.category"
              @update:modelValue="(v) => { filters.category = v; onFilterChange() }"
              :options="categories.map(c => ({ label: c.name, value: c.name }))"
              allLabel="全部"
              placeholder="全部"
              searchPlaceholder="搜索分类..."
              ariaLabel="分类"
            />
          </div>
          <div>
            <label class="block text-xs font-medium text-notion-muted dark:text-notion-muted-dark mb-1.5">排序</label>
            <SearchableSelect
              :modelValue="filters.sort"
              @update:modelValue="(v) => { filters.sort = v; onFilterChange() }"
              :options="SORT_OPTIONS"
              :searchable="false"
              ariaLabel="排序"
            />
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-xs font-medium text-notion-muted dark:text-notion-muted-dark mb-1.5">起始日期</label>
              <input v-model="filters.dateFrom" @change="onFilterChange" type="date" class="input-field text-sm" />
            </div>
            <div>
              <label class="block text-xs font-medium text-notion-muted dark:text-notion-muted-dark mb-1.5">结束日期</label>
              <input v-model="filters.dateTo" @change="onFilterChange" type="date" class="input-field text-sm" />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Batch actions (fixed, conditional, admin only) -->
    <div v-if="authStore.isAdmin && selectedIds.length > 0" class="flex-shrink-0 flex flex-wrap items-center gap-2 sm:gap-3 mb-3 sm:mb-4 p-2.5 sm:p-3 bg-notion-accent/5 dark:bg-notion-accent-dark/10 rounded-card border border-notion-accent/20 dark:border-notion-accent-dark/20">
      <span class="text-xs sm:text-sm font-medium text-notion-accent dark:text-notion-accent-dark">
        已选 {{ selectedIds.length }} 项
      </span>
      <div class="flex items-center gap-2">
        <div class="w-32 sm:w-44">
          <SearchableSelect
            v-model="batchCategoryValue"
            :options="categories.map(c => ({ label: c.name, value: c.name }))"
            placeholder="选择分类"
            searchPlaceholder="搜索分类..."
            ariaLabel="批量移动分类"
          />
        </div>
        <button @click="batchUpdateCategory" :disabled="batchCategoryLoading" class="btn-secondary text-xs py-1.5 px-2 sm:px-3">
          {{ batchCategoryLoading ? '修改中...' : '改分类' }}
        </button>
      </div>
      <span v-if="batchError" class="text-xs text-red-500 dark:text-red-400">{{ batchError }}</span>
      <button @click="batchDelete" :disabled="batchDeleting" class="btn-danger text-xs py-1.5 px-2 sm:px-3">
        {{ batchDeleting ? '删除中...' : '批量删除' }}
      </button>
    </div>

    <!-- 列表：高度 = 滚动容器可视高度 - 底部留白，数据在卡内滚动，分页固定在卡片底部；
         滚过搜索卡片时整个卡片（含分页）恰好完整显示 -->
    <div ref="listCardRef" class="card p-0 overflow-hidden flex flex-col mb-8 lg:h-[var(--list-h,auto)]" :style="listCardStyle">
      <!-- Loading Skeleton：仅首次加载（列表为空）显示；翻页保留旧数据，新数据到达后播放滑入动画，避免闪烁 -->
      <div v-if="loading && questions.length === 0" class="p-4 space-y-3">
        <div v-for="i in 6" :key="i" class="flex items-center gap-4 py-3 border-b border-notion-border dark:border-notion-border-dark last:border-0">
          <Skeleton width="16px" height="16px" rounded="4px" />
          <Skeleton width="40px" height="14px" />
          <Skeleton width="56px" height="20px" rounded="6px" />
          <div class="flex-1"><Skeleton height="14px" /></div>
          <Skeleton width="80px" height="14px" />
          <Skeleton width="60px" height="14px" />
        </div>
      </div>

      <!-- Empty -->
      <div v-else-if="questions.length === 0" class="flex-1 flex flex-col items-center justify-center p-4 py-24">
        <svg class="w-10 h-10 sm:w-12 sm:h-12 text-notion-muted dark:text-notion-muted-dark mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/>
        </svg>
        <p class="text-sm text-notion-muted dark:text-notion-muted-dark">暂无题目</p>
        <button v-if="authStore.isAdmin" @click="addQuestion" class="btn-primary mt-4 text-sm">添加第一道题</button>
      </div>

      <!-- Content -->
      <template v-else>
        <!-- PC 端：表格布局（≥1024px），占据卡片剩余高度并在内部滚动 -->
        <div class="hidden lg:block flex-1 min-h-0 overflow-x-auto overflow-y-auto">
          <table class="w-full text-sm">
            <thead class="sticky top-0 z-10 bg-notion-surface dark:bg-notion-surface-dark">
              <tr class="border-b border-notion-border dark:border-notion-border-dark">
                <th class="w-10 px-4 py-3">
                  <input type="checkbox" :checked="allSelected" @change="toggleSelectAll" class="rounded accent-notion-accent dark:accent-notion-accent-dark" />
                </th>
                <th class="text-left px-4 py-3 font-medium text-notion-muted dark:text-notion-muted-dark">ID</th>
                <th class="text-left px-4 py-3 font-medium text-notion-muted dark:text-notion-muted-dark">题型</th>
                <th class="text-left px-4 py-3 font-medium text-notion-muted dark:text-notion-muted-dark">内容</th>
                <th class="text-left px-4 py-3 font-medium text-notion-muted dark:text-notion-muted-dark">分类</th>
                <th class="text-left px-4 py-3 font-medium text-notion-muted dark:text-notion-muted-dark">创建时间</th>
                <th class="text-right px-4 py-3 font-medium text-notion-muted dark:text-notion-muted-dark">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="q in questions"
                :key="q.id"
                class="border-b border-notion-border dark:border-notion-border-dark last:border-0 hover:bg-notion-surface/50 dark:hover:bg-notion-surface-dark/50 transition-colors"
              >
                <td class="px-4 py-3">
                  <input type="checkbox" :checked="selectedIds.includes(q.id)" @change="toggleSelect(q.id)" class="accent-notion-accent dark:accent-notion-accent-dark" />
                </td>
                <td class="px-4 py-3 text-notion-muted dark:text-notion-muted-dark font-mono text-xs">{{ q.id }}</td>
                <td class="px-4 py-3">
                  <span :class="['badge', TYPE_COLORS[q.type] || 'badge-type']">{{ q.type }}</span>
                </td>
                <td class="px-4 py-3 max-w-xs">
                  <router-link :to="`/questions/${q.id}`" @click="savePageState" class="text-notion-text dark:text-notion-text-dark hover:text-notion-accent dark:hover:text-notion-accent-dark line-clamp-2 transition-colors" v-html="highlight(q.content)">
                  </router-link>
                </td>
                <td class="px-4 py-3">
                  <div class="flex items-center gap-1.5">
                    <span class="badge badge-category">{{ q.category || '默认' }}</span>
                    <span
                      v-if="categoryScoreMap[q.category] !== undefined"
                      class="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 font-medium"
                    >{{ categoryScoreMap[q.category] }}分</span>
                  </div>
                </td>
                <td class="px-4 py-3 text-notion-muted dark:text-notion-muted-dark whitespace-nowrap">{{ formatDate(q.created_at, 'datetime') }}</td>
                <td class="px-4 py-3 text-right">
                  <div class="flex items-center justify-end gap-1">
                    <button @click="savePageState(); router.push(`/questions/${q.id}`)" class="p-1.5 rounded-btn hover:bg-gray-100 dark:hover:bg-gray-800 text-notion-muted dark:text-notion-muted-dark transition-colors" title="查看详情">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                      </svg>
                    </button>
                    <button v-if="authStore.isAdmin" @click="editQuestion(q)" class="p-1.5 rounded-btn hover:bg-gray-100 dark:hover:bg-gray-800 text-notion-muted dark:text-notion-muted-dark transition-colors" title="编辑">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                      </svg>
                    </button>
                    <button v-if="authStore.isAdmin" @click="deleteQuestion(q)" class="p-1.5 rounded-btn hover:bg-red-50 dark:hover:bg-red-900/20 text-notion-muted dark:text-notion-muted-dark hover:text-red-500 transition-colors" title="删除">
                      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                      </svg>
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- 移动端与平板：卡片随页面自然延伸 -->
        <div class="lg:hidden">
          <!-- 移动端全选（桌面端表格自带表头全选） -->
          <div class="flex items-center gap-2 px-3 py-2 bg-notion-surface dark:bg-notion-surface-dark border-b border-notion-border dark:border-notion-border-dark">
            <input
              type="checkbox"
              :checked="allSelected"
              @change="toggleSelectAll"
              class="accent-notion-accent dark:accent-notion-accent-dark"
            />
            <span class="text-xs text-notion-muted dark:text-notion-muted-dark">
              {{ allSelected ? '取消全选' : '全选' }}（{{ questions.length }} 题）
            </span>
          </div>
          <div class="divide-y divide-notion-border dark:divide-notion-border-dark">
            <div
              v-for="q in questions"
              :key="q.id"
              class="p-3 hover:bg-notion-surface/50 dark:hover:bg-notion-surface-dark/50 transition-colors"
            >
              <div class="flex items-start gap-3">
                <!-- Checkbox -->
                <input
                  type="checkbox"
                  :checked="selectedIds.includes(q.id)"
                  @change="toggleSelect(q.id)"
                  class="mt-1 accent-notion-accent dark:accent-notion-accent-dark"
                />

                <!-- Content -->
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-1.5 mb-1.5">
                    <span :class="['badge text-[10px]', TYPE_COLORS[q.type] || 'badge-type']">{{ q.type }}</span>
                    <span class="badge badge-category text-[10px]">{{ q.category || '默认' }}</span>
                    <span
                      v-if="categoryScoreMap[q.category] !== undefined"
                      class="text-[10px] px-1 py-0.5 rounded bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 font-medium"
                    >{{ categoryScoreMap[q.category] }}分</span>
                    <span class="text-[10px] text-notion-muted dark:text-notion-muted-dark ml-auto">#{{ q.id }}</span>
                  </div>
                  <router-link
                    :to="`/questions/${q.id}`"
                    @click="savePageState"
                    class="text-sm text-notion-text dark:text-notion-text-dark hover:text-notion-accent dark:hover:text-notion-accent-dark line-clamp-2 transition-colors block"
                    v-html="highlight(q.content)"
                  ></router-link>
                  <div class="flex items-center justify-between mt-2">
                    <span class="text-[10px] text-notion-muted dark:text-notion-muted-dark">{{ formatDate(q.created_at, 'datetime') }}</span>
                    <div class="flex items-center gap-1">
                      <button @click="savePageState(); router.push(`/questions/${q.id}`)" class="p-1.5 rounded-btn hover:bg-gray-100 dark:hover:bg-gray-800 text-notion-muted dark:text-notion-muted-dark transition-colors" title="查看详情">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
                        </svg>
                      </button>
                      <button v-if="authStore.isAdmin" @click="editQuestion(q)" class="p-1.5 rounded-btn hover:bg-gray-100 dark:hover:bg-gray-800 text-notion-muted dark:text-notion-muted-dark transition-colors" title="编辑">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                        </svg>
                      </button>
                      <button v-if="authStore.isAdmin" @click="deleteQuestion(q)" class="p-1.5 rounded-btn hover:bg-red-50 dark:hover:bg-red-900/20 text-notion-muted dark:text-notion-muted-dark hover:text-red-500 transition-colors" title="删除">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Pagination -->
        <PaginationBar
          :page="filters.page"
          :totalPages="totalPages"
          :total="total"
          :pageSize="filters.pageSize"
          :paginationRange="paginationRange"
          @goToPage="goToPage"
          @update:pageSize="(v) => { filters.pageSize = v; onFilterChange() }"
        />
      </template>
    </div>

    <!-- Question Form Modal -->
    <QuestionFormModal
      v-if="showForm"
      :question="editingQuestion"
      :categories="categories"
      @close="showForm = false"
      @submit="handleFormSubmit"
    />
  </div>
</template>
