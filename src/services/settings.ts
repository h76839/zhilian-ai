import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'

export interface AppSettings {
  theme: 'light' | 'dark' | 'system'
  fontSize: 'sm' | 'md' | 'lg'
  apiBaseUrl: string
  apiKey: string
  chatModel: string
  visionModel: string
  visionBaseUrl?: string
  visionApiKey?: string
  aiExplainTrigger: 'manual' | 'on_wrong' | 'always'
  removeWrongAfterCorrect: number
}

export const SETTINGS_KEY = 'ai_quiz_settings'
export const defaults: AppSettings = {
  theme: 'system',
  fontSize: 'md',
  apiBaseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  chatModel: 'gpt-4o-mini',
  visionModel: '',
  visionBaseUrl: '',
  visionApiKey: '',
  aiExplainTrigger: 'manual',
  removeWrongAfterCorrect: 3,
}

export function loadSettings(): AppSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
    return {
      theme: s?.theme === 'dark' || s?.theme === 'light' ? s.theme : 'system',
      fontSize: s?.fontSize === 'sm' || s?.fontSize === 'lg' ? s.fontSize : 'md',
      apiBaseUrl: typeof s?.apiBaseUrl === 'string' && s.apiBaseUrl.trim() || defaults.apiBaseUrl,
      apiKey: typeof s?.apiKey === 'string' ? s.apiKey : '',
      chatModel: typeof s?.chatModel === 'string' && s.chatModel.trim() || defaults.chatModel,
      visionModel: typeof s?.visionModel === 'string' ? s.visionModel : '',
      visionBaseUrl: typeof s?.visionBaseUrl === 'string' ? s.visionBaseUrl : '',
      visionApiKey: typeof s?.visionApiKey === 'string' ? s.visionApiKey : '',
      aiExplainTrigger: s?.aiExplainTrigger === 'on_wrong' || s?.aiExplainTrigger === 'always'
        ? s.aiExplainTrigger : defaults.aiExplainTrigger,
      removeWrongAfterCorrect: Number.isSafeInteger(s?.removeWrongAfterCorrect) && s.removeWrongAfterCorrect > 0
        ? s.removeWrongAfterCorrect : defaults.removeWrongAfterCorrect,
    }
  } catch {
    return { ...defaults }
  }
}

export function saveSettings(settings: AppSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  applyAppearance(settings)
}

export type Appearance = Pick<AppSettings, 'theme' | 'fontSize'>

function applyAppearance({ theme, fontSize }: Appearance) {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.dataset.fontSize = fontSize
  if (Capacitor.isNativePlatform()) {
    void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {})
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--surface-0').trim())
}

export function initAppearance() {
  const sync = () => applyAppearance(loadSettings())
  sync()
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sync)
  window.addEventListener('storage', event => {
    if (!event.key || event.key === SETTINGS_KEY) sync()
  })
}

export function getVisionModel(settings: AppSettings) {
  return settings.visionModel.trim() || settings.chatModel.trim()
}

export function getEndpoint(settings: AppSettings, kind: 'chat' | 'vision') {
  const vision = kind === 'vision'
  return {
    base: (vision && settings.visionBaseUrl?.trim()) || settings.apiBaseUrl.trim(),
    key: (vision && settings.visionApiKey?.trim()) || settings.apiKey.trim(),
    model: vision ? getVisionModel(settings) : settings.chatModel.trim(),
  }
}
