<template>
  <el-dialog
    v-model="visible"
    title="调整头像"
    width="360px"
    append-to-body
    :close-on-click-modal="false"
    class="avatar-crop-dialog"
    @opened="draw"
    @closed="reset"
  >
    <div class="avatar-crop">
      <canvas
        ref="canvasRef"
        class="avatar-crop__canvas"
        :width="VIEW_SIZE"
        :height="VIEW_SIZE"
        data-testid="avatar-crop-canvas"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      />
      <el-slider
        v-model="zoom"
        class="avatar-crop__zoom"
        :min="MIN_ZOOM"
        :max="MAX_ZOOM"
        :step="0.05"
        :disabled="!ready"
        data-testid="avatar-crop-zoom"
        aria-label="缩放头像"
      />
      <p class="avatar-crop__hint">拖动图片调整位置，滑块缩放；输出为 256×256 圆形头像</p>
    </div>
    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button
        type="primary"
        :loading="uploading"
        :disabled="!ready"
        data-testid="avatar-crop-confirm"
        @click="confirm"
      >
        确定
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { authApi } from '../../api/auth'
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampState,
  sourceRect,
  type CropState,
} from '../../utils/avatarCrop'

/**
 * 头像裁剪对话框：本地预览 + 拖拽/缩放，只把**成品**上传。
 *
 * 预览只是给人看的：真正导出走 `sourceRect()` 给的源图矩形，直接一步画到
 * 256×256 的离屏 canvas —— 不经过预览画布，避免「预览 280px 再放大」的二次采样。
 * 数学部分在 `utils/avatarCrop.ts`（T2 用纯函数钉住），这里只管 DOM 与网络。
 */
const props = defineProps<{
  visible: boolean
  file: File | null
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  uploaded: [avatar: string]
}>()

const VIEW_SIZE = 280
const OUTPUT_SIZE = 256

const visible = computed({
  get: () => props.visible,
  set: (value) => emit('update:visible', value),
})

const canvasRef = ref<HTMLCanvasElement | null>(null)
const state = ref<CropState>({ offsetX: 0, offsetY: 0, zoom: 1 })
const ready = ref(false)
const uploading = ref(false)

let image: HTMLImageElement | null = null
let objectUrl: string | null = null
let dragging = false
let lastClientX = 0
let lastClientY = 0

const zoom = computed({
  get: () => state.value.zoom,
  set: (value: number) => {
    if (!image) return
    state.value = clampState(
      { ...state.value, zoom: value },
      image.naturalWidth,
      image.naturalHeight,
      VIEW_SIZE,
    )
    draw()
  },
})

function releaseObjectUrl(): void {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
}

function draw(): void {
  const canvas = canvasRef.value
  if (!canvas || !image || !ready.value) return
  const context = canvas.getContext('2d')
  if (!context) return
  const rect = sourceRect(state.value, image.naturalWidth, image.naturalHeight, VIEW_SIZE)
  context.clearRect(0, 0, VIEW_SIZE, VIEW_SIZE)
  context.drawImage(image, rect.sx, rect.sy, rect.size, rect.size, 0, 0, VIEW_SIZE, VIEW_SIZE)
}

async function load(file: File): Promise<void> {
  releaseObjectUrl()
  ready.value = false
  state.value = { offsetX: 0, offsetY: 0, zoom: 1 }
  await nextTick()

  const url = URL.createObjectURL(file)
  objectUrl = url
  const img = new Image()
  image = img
  img.onload = () => {
    ready.value = true
    // el-dialog 首次打开时 body 是懒挂载的，onload 可能早于 canvas 出现。
    void nextTick().then(draw)
  }
  img.onerror = () => {
    ready.value = false
    ElMessage.error('图片无法读取，请换一张再试')
  }
  img.src = url
}

function reset(): void {
  releaseObjectUrl()
  image = null
  ready.value = false
  uploading.value = false
  dragging = false
  state.value = { offsetX: 0, offsetY: 0, zoom: 1 }
}

watch(
  () => [props.visible, props.file] as const,
  ([open, file]) => {
    if (open && file) void load(file)
  },
  { immediate: true },
)

function onPointerDown(event: PointerEvent): void {
  if (!ready.value) return
  dragging = true
  lastClientX = event.clientX
  lastClientY = event.clientY
  // 指针捕获：拖到画布外仍继续收到 move/up，否则快速拖拽会「粘住」。
  ;(event.target as HTMLElement | null)?.setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (!dragging || !image) return
  const deltaX = event.clientX - lastClientX
  const deltaY = event.clientY - lastClientY
  lastClientX = event.clientX
  lastClientY = event.clientY
  state.value = clampState(
    {
      ...state.value,
      offsetX: state.value.offsetX + deltaX,
      offsetY: state.value.offsetY + deltaY,
    },
    image.naturalWidth,
    image.naturalHeight,
    VIEW_SIZE,
  )
  draw()
}

function onPointerUp(): void {
  dragging = false
}

async function confirm(): Promise<void> {
  if (!image || !ready.value) return
  const canvas = document.createElement('canvas')
  canvas.width = OUTPUT_SIZE
  canvas.height = OUTPUT_SIZE
  const context = canvas.getContext('2d')
  if (!context) {
    ElMessage.error('当前浏览器不支持图片处理')
    return
  }
  const rect = sourceRect(state.value, image.naturalWidth, image.naturalHeight, VIEW_SIZE)
  context.drawImage(image, rect.sx, rect.sy, rect.size, rect.size, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE)

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/png')
  })
  if (!blob) {
    ElMessage.error('图片处理失败，请换一张再试')
    return
  }

  uploading.value = true
  try {
    const { data } = await authApi.uploadAvatar(
      new File([blob], 'avatar.png', { type: 'image/png' }),
    )
    emit('uploaded', data.avatar)
    visible.value = false
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出（invalid_avatar / avatar_too_large）
  } finally {
    uploading.value = false
  }
}

onBeforeUnmount(releaseObjectUrl)
</script>

<style scoped>
.avatar-crop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

.avatar-crop__canvas {
  width: 280px;
  height: 280px;
  border-radius: 50%;
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  cursor: grab;
  touch-action: none;
}

.avatar-crop__canvas:active {
  cursor: grabbing;
}

.avatar-crop__zoom {
  width: 100%;
  padding: 0 8px;
}

.avatar-crop__hint {
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  line-height: 1.6;
  text-align: center;
}
</style>
