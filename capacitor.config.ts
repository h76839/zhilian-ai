import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.zhilian.aiquiz',
  appName: '知练 AI',
  webDir: 'dist',
  loggingBehavior: 'none',
  server: { androidScheme: 'https' },
}

export default config
