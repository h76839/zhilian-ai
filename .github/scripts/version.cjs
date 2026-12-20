const { appendFileSync } = require('node:fs')
const { GITHUB_EVENT_NAME, GITHUB_REF_NAME, GITHUB_OUTPUT, INPUT_VERSION } = process.env
const requested = GITHUB_EVENT_NAME === 'push' ? GITHUB_REF_NAME : INPUT_VERSION
const version = (requested || '').trim().replace(/^v/, '')
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.(?:0|[1-9]\d*))?$/.test(version)) {
  throw new Error('版本号应类似 v1.0.0 或 v1.0.0-rc.1')
}
appendFileSync(GITHUB_OUTPUT, 'version=' + version + '\ntag=v' + version + '\nprerelease=' + version.includes('-') + '\n')
