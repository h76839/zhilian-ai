# Android 与 PWA 安装指南

## 开始前

安装 Node.js 24 和 npm，在仓库根目录执行以下命令。构建会把 PDF.js 的字体、中文映射和解码资源复制到本机，首次安装依赖需要网络。

```bash
npm ci
npm run build
```

## 浏览器安装

**Windows 11**　运行 `npm run preview`，用 Edge 或 Chrome 打开终端显示的 localhost 地址，点击地址栏安装图标。离线功能使用生产构建，开发服务器仅供调试。

**安卓局域网**　电脑和手机连接同一个可信 Wi-Fi。用 `ipconfig` 查看电脑的局域网 IPv4。普通 HTTP 局域网 IP 无法满足 [PWA 安装和离线缓存条件](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)。若已有手机信任的 HTTPS 证书，可直接将证书和私钥分别放到 `.local\tls\lan.pem` 和 `.local\tls\lan-key.pem`，跳到第 3 步。

1. 在电脑安装 [mkcert](https://github.com/FiloSottile/mkcert#mobile-devices)。在项目根目录执行下列命令，将示例 IP 换成电脑的实际地址。

```powershell
New-Item -ItemType Directory -Force .local\tls\ca
$env:CAROOT = Join-Path $PWD '.local\tls\ca'
mkcert -cert-file .local\tls\lan.pem -key-file .local\tls\lan-key.pem 192.168.1.23 localhost 127.0.0.1
Copy-Item -LiteralPath .local\tls\ca\rootCA.pem -Destination .local\tls\zhilian-root.crt
```

2. 仅把自己生成的 `zhilian-root.crt` 传给自己的手机，在安卓设置搜索「安装证书」，选择 CA 证书。信任根证书会影响设备对其他网站的验证，请妥善保管密钥，切勿传输 `rootCA-key.pem`、`lan-key.pem` 或整个项目目录。停止使用后可移除这份 CA。
3. 运行 `npm run preview:lan`，仅在受信任的专用网络放行 TCP 4173。手机 Chrome 打开 `https://192.168.1.23:4173`（替换 IP），确认无证书警告后，从菜单选择「安装应用」或「添加到主屏幕」。
4. 首次保持联网，等资源缓存完成后刷新一次，再开飞行模式验证刷题。更新时重新构建、启动同地址服务并联网打开应用。电脑 IP 变化需重签证书，地址变化也会切换本地存储空间，建议固定 IP。按 Ctrl+C 停止服务。

## 本地构建 Android APK

1. 安装 [Android Studio](https://capacitorjs.com/docs/android)，用 SDK Manager 安装 Android SDK Platform 36、Build Tools 35.0.0、Platform Tools 和 Command-line Tools，Gradle JDK 使用 21。首次 Gradle 同步需要网络。
2. 每次修改前端后在项目根目录运行 `npm run android:sync`。该命令会重新构建并同步到已有的 `android/`，无需重复添加平台。
3. 在 Android Studio 用 Open 打开 `android/`，或运行 `npx cap open android`。等待 Gradle Sync 完成，选择 app 的 debug 变体，在 Build 菜单选择 [Generate App Bundles or APKs → Generate APKs](https://developer.android.com/build/build-for-release)。也可在设置好 JAVA_HOME 和 ANDROID_HOME 后执行以下命令。

```powershell
.\android\gradlew.bat -p android assembleDebug
```

4. 成功后从 `android\app\build\outputs\apk\debug\app-debug.apk` 取安装包，传至手机安装。仅为可信文件临时允许来源安装。正式发布请选择 Generate Signed Bundle / APK，并备份签名密钥。

## 数据与隐私

- 不同浏览器、不同来源和原生 APK 各自保存本地数据。换设备、改地址、卸载或清理应用前，在「设置 → 数据管理与备份」导出全量 JSON，传到目标设备后从首页或设置导入。合并保留原库，覆盖会替换全部题库。
- 默认备份包含追问记录，勾选设置后还会包含明文 API 密钥。分享给同学用首页「导出」，先检查缓存解析中是否有个人信息。安卓 APK 通过系统文件选择器保存。
- 题库、刷题和已缓存解析可离线使用。实时 AI 需要网络及可用的 HTTPS 接口。接口需允许应用来源的跨域请求，原生默认来源为 `https://localhost`。
