<div align="center">

<img src="public/icon-192.png" width="86" alt="知练 AI 图标">

# 知练 AI

把文档、表格和截图整理成离线题库。在电脑上刷题，在平板上圈画演算，遇到难题再向 AI 追问。

![React](https://img.shields.io/badge/React-19-087EA4?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white)
![Dexie](https://img.shields.io/badge/Dexie-IndexedDB-008968)
![Capacitor](https://img.shields.io/badge/Capacitor-8-119EFF?logo=capacitor&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-Windows-32404A?logo=electron&logoColor=white)
[![MIT](https://img.shields.io/badge/License-MIT-238636)](LICENSE)

[下载安装](#下载安装) · [界面预览](#界面预览) · [导入题库](#导入题库) · [DeepSeek 新手教程](#deepseek-新手教程) · [配置模型](#配置模型) · [本地开发](#本地开发)

</div>

## v1.0.1 更新亮点

- **从首页配置 AI**　点击学习概览下方的「配置 AI 解析与追问」，进入设置查看 DeepSeek 新手教程。填写并保存密钥后，入口会显示「管理 AI 设置」。
- **更新前备份题库**　点击「更新软件前，请先导出题库」再选「保存 JSON」，把全量备份保存到应用外。默认不导出设置和 API 密钥。

[查看本次更新日志（TXT）](docs/releases/zhilian-ai-v1.0.1.txt) · [查看全部版本](https://github.com/h76839/zhilian-ai/releases)

### 主要功能

- **在题目上做笔记**　圈出病例里的关键词、划掉干扰项，点「完成」就能继续答题。下次打开同一道题，批注还在。
- **边看题，边演算**　平板横屏和电脑可以左右分屏，手机从底部展开草稿纸。全量备份会带上笔迹，分享单套题库时默认不带。
- **更快找到要练的题**　首页支持搜索题库名、简介和题目标签。学习日历用小圆点标出练习日，底部显示今天的答题次数与正确率。
- **更容易开始用 AI**　在「AI 与系统设置」里打开「DeepSeek 新手教程」，逐步完成密钥创建、接口测试和保存。

## 下载安装

在 [最新发布页](https://github.com/h76839/zhilian-ai/releases/latest) 展开 **Assets**。Windows 用户从下面两种版本中任选一种，Android 用户下载 APK。

| 平台 | 下载文件 | 使用方式 |
| --- | --- | --- |
| Windows 11 x64 | `zhilian-ai-windows-setup-版本号-x64.exe` | 运行安装向导，可选安装位置 |
| Windows 11 x64 | `zhilian-ai-windows-portable-版本号-x64.exe` | 免安装启动，题库仍存在本机用户目录 |
| Android 7.0 及以上 | `zhilian-ai-android.apk` | 下载到手机，允许当前来源安装，建议使用最新 Android System WebView |
| 浏览器 / PWA | 无需安装包 | 在 HTTPS 或 localhost 打开生产版，用 Edge 或 Chrome 的安装菜单添加到桌面 |

Windows 包未使用代码签名证书。Android 包采用调试签名，云端每次构建的密钥可能不同，覆盖安装可能失败。**卸载、切换客户端或清理站点数据前请先导出备份。**

首次使用可在首页打开「示例题库：数学与计算机基础」，选择「顺序刷题」。不配置模型也能练习本地题目、复习错题和查看已有解析。

## 界面预览

**题库首页** · 暖纸浅色与暖炭深色，支持跟随系统。点击图片可放大。

| 浅色模式 | 深色模式 |
| :---: | :---: |
| [![暖纸首页与学习日历](docs/screenshots/home.png)](docs/screenshots/home.png) | [![深色首页与学习日历](docs/screenshots/home-dark.png)](docs/screenshots/home-dark.png) |

**同一道题，平板和手机各有合适的布局。** 在平板上对照题目写下换元步骤，在手机上单手选择答案。

<table>
<tr>
<td width="74%" align="center"><img src="docs/screenshots/tablet.png" alt="平板左侧显示定积分题，右侧方格草稿纸上写着换元步骤"></td>
<td width="26%" align="center"><img src="docs/screenshots/mobile.png" alt="手机竖屏刷题与底部导航"></td>
</tr>
</table>

| 对照题库解析，继续追问 | 导入预览，核对分离答案 |
| :---: | :---: |
| [![定积分题、缓存解析与追问入口](docs/screenshots/practice.png)](docs/screenshots/practice.png) | [![五种题型与自动匹配的答案](docs/screenshots/import.png)](docs/screenshots/import.png) |

以上画面使用示例题、演示笔迹和预置解析。实际 AI 回复取决于所选模型。

## 导入题库

在「导入题库」选择来源，检查识别结果后决定新建题库或追加到已有题库。只有确认入库才会写入题库。

| 来源 | 适用场景 | 处理方式 |
| --- | --- | --- |
| Excel / CSV | 一行一道题的表格 | 首表自动识别题干、题型、选项 A–F、答案、解析和标签等列，可手动映射。列映射和转换本身消耗 0 Token |
| Word、TXT、Markdown | `.docx`、`.txt`、`.md`、`.markdown` 文本试卷 | 提取文字，按题号切片，能在本地识别的结构化内容优先本地处理 |
| PDF 文本模式 | 可复制文字的试卷 | 按选定页码提取文字，使用文本模型拆题 |
| PDF 视觉模式 | 扫描件、复杂公式和图表 | 逐页渲染并发送给视觉模型，可限制页码范围 |
| 图片和剪贴板 | 多张截图、拍照试题 | 选择、拖放或在导入页按 `Ctrl+V`，可保留原图作为配图 |
| 手动 JSON | 已整理好的题目或其他工具的输出 | 复制标准拆题提示词，粘贴 JSON 数组或含题目与答案区的对象 |

> **希望完全离线导入？** 使用 Excel、CSV 或手动 JSON，并关闭默认开启的「无答案题自动用 AI 补全参考答案」。开关开启且接口已配置时，缺答案题可能产生调用费用。

### 处理跨页题、合卷和医学配伍题

- **跨页断题**　根据相邻分片的重叠内容和页首残片补接题干、选项与解析，按选项编号合并。无法可靠缝合的内容留在预览台核对。
- **多套试卷**　按文档顺序识别独立答案区，按卷、原题号和题型分桶，优先回填上方最近的未答题。可按卷检查漏题、重号和疑似答案错位，对照原文、补录、手动匹配或校准答案序列。
- **B1 型配伍题**　把共用备选答案绑定到对应子题，支持跨页绑定、整组选项一键同步和练习时同组跳转。A3/A4 型题会提示模型将共用材料附在各子题前。
- **无答案题**　原文与分离答案匹配完成后，才会把剩余有效题干和选项交给文本模型。普通题每批 8 道，长简答和论述题每批 5 道，默认并发 3。仅补参考答案，详细解析留到刷题时生成。中止保留已完成部分，可重试剩余题。
- **人工复核**　按题型、异常或「仅看 AI 补全题」筛选，直接修正题型、题干、选项、答案和解析，实时预览 Markdown 与 LaTeX。AI 补全标记随题目入库和备份迁移。

<details>
<summary>试一试可直接粘贴的 JSON 示例</summary>

```json
{
  "questions": [
    {
      "sourceNumber": "1",
      "type": "single",
      "stem": "当 $x=3$ 时，$x^2$ 的值是多少？",
      "options": [{"key": "A", "text": "6"}, {"key": "B", "text": "9"}],
      "answer": [],
      "tags": ["代数"]
    }
  ],
  "answerBlocks": [
    {"targetType": "single", "items": [{"sourceNumber": "1", "answer": ["B"]}]}
  ]
}
```

这道题会从答案区匹配到 B。导入页的「查看标准拆题 Prompt」包含完整字段规则。

</details>

## 刷题与复习

- 顺序练习、随机刷题、背题模式、错题重做和收藏专练。答题卡可直接跳题。首页学习日历可切换月份，点「今天」回到当月。
- 首页点击题型标签即可专练。单选和判断即时判分，多选统一提交，填空逐空填写，填空和简答对照参考答案自评。名词解释和论述题按简答题练习，导入时保留对应标签。
- 首页「继续刷题」回到最近未完成的练习。题库、练习模式、题型和「仅看错题」各自保存进度，随机题序也会恢复。答题卡中的「重置进度」仅重置当前一轮，保留历史记录和解析。
- 答题卡红点标记当前仍在错题本中的题，格子底色反映本轮对错。可随时切换「仅看错题」，连续答对达到设定次数后自动移出错题本。
- Markdown、GFM 表格、KaTeX 行内和块级公式、题目配图放大。支持浅色、深色、跟随系统及小中大三档字号。
- 按题流式生成 AI 解析，可选手动、仅答错自动、每题自动。背题模式仅手动触发。**命中本地缓存时无需重复请求**，主动重新生成及追问会发起新请求。
- 在当前题目下追问，选择通俗示例、干扰项分析或生成变式题。追问记录按题保存。模型如 `deepseek-reasoner` 返回 `reasoning_content` 时支持折叠查看。

### 手写批注与草稿纸

在刷题页点「批注」可直接圈画题干与选项。点「完成」后笔迹仍然可见，可以继续点选答案。点「草稿纸」打开独立演算区，宽屏左右分栏，窄屏从底部展开。

- 触控设备默认「仅笔写」，可防止手掌落笔。想用手指或鼠标写字时关闭它。笔压和笔尾橡皮擦取决于设备及浏览器上报的信号。
- 钢笔可选三色、三档粗细，荧光笔可划重点。橡皮擦会擦除整笔。两块画布可以分别撤销、重做和清空。
- 笔迹按题自动保存。选中「切题时自动清空草稿」会打开临时纸，切题即丢弃临时内容。取消勾选可回到原先保存的草稿。

### 键盘与手势

| 操作 | 快捷方式 |
| --- | --- |
| 搜索题库 | 首页 `Ctrl+K` 或 `⌘ K` 聚焦，`Esc` 清空并退出搜索 |
| 选择选项 | `1–6` 或 `A–F`，按当前题目选项数生效 |
| 提交多选或进入下一题 | `Enter` |
| 上一题 / 下一题 | `←` / `→`，手机右滑 / 左滑 |
| 切换收藏 | `S` |
| 追问发送 / 换行 | `Enter` / `Shift+Enter`，输入时停用刷题快捷键 |

## DeepSeek 新手教程

想让 AI 讲一道错题？你只需要在 DeepSeek 创建一串自己的密钥，回到知练填好三项。只刷本地题库、看已有解析，可以跳过这份教程。

**API Key 是什么？** 它是一串让知练能用你的 DeepSeek 账户提问的字符。别人拿到也能消耗你的余额，请像保管密码一样保管它。

### 1　注册或登录 DeepSeek 开放平台

用手机或电脑浏览器打开 **[https://platform.deepseek.com/sign_in](https://platform.deepseek.com/sign_in)**。这个网址用来登录，别填到知练里。

选择手机号登录，输入自己的手机号，获取短信验证码并填入，按页面提示完成注册或登录。如果没有手机号选项，就用页面提供的方式。看到「DeepSeek 开放平台」就找对了。如果只看到聊天框，回到上面的链接。

### 2　查看余额，按需充值

打开[充值页面](https://platform.deepseek.com/top_up)查看可用余额。已有余额就跳过。没有余额又想试用，可以在官网小额充值，例如 **10 元**，具体金额以页面可选项为准。

DeepSeek 按发送和收到的内容量计费。这里选价格较低的 Flash 模型，费用可查[官方模型与价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。测试连接、AI 拆题、补答案和追问也会消耗余额。

### 3　创建并复制自己的密钥

1. 登录后打开 [API keys 管理页](https://platform.deepseek.com/api_keys)。手机上也可以点左上角 **☰**，找到 **API keys**。
2. 点右侧黑色的 **创建 API key**。如果需要填名称，可以写「知练刷题」，然后确认创建。
3. 弹窗里会出现一长串字符，点 **复制**。完整密钥只在创建时显示一次。先别关掉弹窗，直接切回知练。

> 要复制的是新弹窗里的完整密钥。列表里的名称、Tracking ID、登录密码和短信验证码都不能用。关掉弹窗后找不到密钥了？删除刚建的那条，再创建一条。

### 4　回到知练，填好三项

电脑点左侧「AI 与系统设置」，手机点底部「设置」。找到「AI 接口配置」，先删掉输入框里原有的示例值，再按下面填写。

- **Base URL**（接口地址）填 `https://api.deepseek.com`
- **API Key**（个人密钥）粘贴刚复制的完整内容。手机长按输入框选「粘贴」，电脑按 Ctrl + V。显示成一排圆点是正常的，不用加引号或 Bearer。
- **解析模型 Chat Model** 填 `deepseek-flash`

第一次配置，**识图 / 拆题模型**留空，**独立视觉接口**保持空白。在「练习偏好」选 **手动点击解析**，刷题时想听讲解再点。这个选项只控制刷题时的解析。

![知练 AI 设置示例，密钥为演示内容](docs/screenshots/deepseek-settings.png)

### 5　先测试，再保存

点 **测试 API 连通性**，等出现 **连接成功**，再点 **保存设置**。看到 **设置已保存** 就完成了。手机上可能需要往下滑才能看到保存按钮。

回到「题库首页」，打开示例题库的「顺序刷题」，选一个答案，再点 **AI 解析此题**。看到讲解逐段出现，就可以继续追问了。

### 如果没连上

- **401**　检查密钥有没有漏复制。如果已经关闭创建弹窗，回到第 3 步重新创建。
- **402**　[检查余额](https://platform.deepseek.com/top_up)，确认充值到账后再试。
- **404 或提示找不到模型**　核对第 4 步的地址和模型名，特别留意地址里应是 `api`，模型名中间有短横线。
- **429 或请求过于频繁**　稍等一会儿再试，避免连续点测试。其他提示可对照[官方错误码](https://api-docs.deepseek.com/zh-cn/quick_start/error_codes/)。

**保护好你的密钥。** 知练把密钥以明文保存在当前设备的浏览器或客户端。只在自己的设备上设置。使用 AI 时，相关题目、作答或对话会发给所配置的服务。别把密钥截图发给别人，分享备份时不要勾选「同时导出设置与 API 配置」。如有泄露，请立即到 [API keys 管理页](https://platform.deepseek.com/api_keys) 删除旧密钥并换新。

[单独查看或分享这份教程](docs/deepseek.md)

## 配置模型

在「AI 与系统设置」填写 Base URL、API Key 和模型 ID，测试连通性后保存。接口需要支持 [OpenAI Chat Completions](https://platform.openai.com/docs/api-reference/chat/create) 协议。应用会处理末尾斜杠及 `/chat/completions`。

- 文本接口负责拆题、缺答案补全、逐题解析和追问。可接入 [DeepSeek](https://api-docs.deepseek.com/)、[OpenAI](https://platform.openai.com/docs/api-reference/chat/create)、[通义千问](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope)、[Gemini](https://ai.google.dev/gemini-api/docs/openai) 或 [Ollama](https://docs.ollama.com/api/openai-compatibility) 的兼容端点。模型名称及区域地址以服务商控制台为准。
- 识图可单独指定 Base URL、密钥和视觉模型，留空的字段分别复用文本配置。**切换到另一家视觉服务时请同时填写它自己的密钥**，避免主密钥被带到其他地址。
- 本机 Ollama 可尝试 `http://localhost:11434/v1` 和已安装的模型名。应用的解析与追问要求密钥非空，免鉴权本地服务可填写占位值 `ollama`。手机上的 localhost 指手机自身。
- 网页和客户端的跨域规则仍然生效。优先使用 HTTPS，确认接口允许当前来源和 Authorization 请求头。视觉、流式输出和思考内容取决于具体模型及网关。

## 本地数据、备份与隐私

题库、图片、刷题记录、错题、收藏、手写批注、草稿、缓存解析和追问保存在本机 IndexedDB（Dexie）。练习断点、未提交的答案、设置及 API Key 以明文保存在当前客户端的 localStorage。JSON 备份不含本机的练习断点，覆盖恢复时会重置断点。项目没有账户系统或内置云同步。

使用 AI 功能时，客户端会向配置的接口发送所需材料及认证信息，可能包括试卷文本、图片、作答内容和追问历史。请勿导入或发送未获授权的材料、可识别患者身份的信息或真实密钥截图。

| 需求 | 操作 |
| --- | --- |
| Windows 与 Android 之间迁移 | 设置 → 数据管理与备份 → 导出全量 JSON。传到目标设备后在首页或设置中导入 |
| 分享单套题库 | 首页题库卡片 → 导出。包含图片和缓存解析，默认去除个人进度与笔迹，可单独勾选批注和草稿，不含私人追问和设置 |
| 保留已有题库 | 选择默认的合并导入，重名自动加后缀，重新关联图片、题目和记录 |
| 恢复整份快照 | 覆盖恢复需要二次确认，会清空原有题库。写入失败时数据库事务回滚 |

**全量备份包含私人追问、批注和按题保存的草稿。** 默认不导出设置和密钥，勾选「同时导出设置与 API 配置」后两套密钥将以明文写入 JSON。浏览器、PWA、桌面端和安卓端的存储可能相互独立，请自行妥善保管备份。

## 本地开发

推荐 Node.js 24 LTS 和 npm。安装依赖后运行下列命令，在浏览器打开终端显示的地址。

```bash
npm install && npm run dev
```

已提交锁文件，复现构建时使用 `npm ci`。Windows PowerShell 5.1 用户可将两条命令分行执行。

| 命令 | 用途 |
| --- | --- |
| `npm run build` | TypeScript 检查、Vite 生产构建、生成 PWA 离线缓存 |
| `npm run preview` | 本地预览生产包 |
| `npm run desktop` | 构建并启动 Electron 窗口 |
| `npm run build:win` | 在 Windows x64 生成 NSIS 安装版与便携版，输出到 `release/` |
| `npm run android:sync` | 构建并同步到现有 Capacitor 工程，见 [Android 与 PWA 指南](ANDROID_BUILD.md) |
| `npm test` | 运行 Playwright 测试，需安装 Google Chrome |

桌面端从应用内的 `dist/` 加载静态资源，使用独立的本地协议和 HashRouter。浏览器及 Android 使用 BrowserRouter。PWA 首次联网缓存完成后可离线刷题，远程模型仍需要网络。

### 自动发版

[Release 工作流](.github/workflows/release.yml) 在推送 `v*` 标签或手动运行时触发。发布稳定版可执行以下命令。

```bash
git tag v1.0.2
git push origin v1.0.2
```

也可在 **Actions → Release → Run workflow** 选择分支，输入 `1.0.2` 或 `v1.0.2-rc.1`。请使用未占用的版本号。Windows 和 Android 并行构建，两个任务通过后才会创建 Release 并附上三个安装包。若有对应的 `docs/releases/zhilian-ai-v版本号.txt`，会同时附上更新日志。仅发版任务有仓库内容写权限，使用 GitHub 内置令牌，不需要模型密钥。

工作流用 Node 20 校验版本、Java 17 准备 SDK，实际构建使用 Node 24 和 JDK 21，以满足 [Capacitor 8](https://capacitorjs.com/docs/updating/8-0)、PDF.js、Electron 和安卓源码要求。

## 贡献与许可

欢迎提交可复现的 Issue 或 Pull Request。请使用自行编写的脱敏样例，移除 API Key、个人备份、签名文件和受版权保护的题库。提交前建议运行 `npm test` 和 `npm run build`。

AI 补全答案、解析和变式题仅供学习参考，可能存在错误。重要结论应核对教材和官方答案，医学内容不能作为临床诊疗依据。

项目代码采用 [MIT License](LICENSE)。第三方依赖、模型服务和用户导入的内容遵循各自的许可及使用条款。
