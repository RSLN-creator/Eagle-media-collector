# 保存流程回归

从仓库根目录执行（Node.js 22 或更新的兼容 LTS，无需下载依赖）：

```sh
node tools/verify.cjs
node tools/verify.cjs --browser
```

默认检查 JS 语法（含可选补丁）、元数据和发布文案，并执行已发现的全部 Node 测试；同一入口供 GitHub Actions 调用。加 `--browser` 才运行全部离线浏览器场景，可用 `node tools/verify.cjs --browser "<浏览器可执行文件>"` 指定路径。新增浏览器夹具须同步更新 runner 与发行脚本中的离线夹具名单，以保持测试接口只在夹具可见。

Node 测试运行真实用户脚本的保存、确认与延迟入库逻辑，在内存中替代宿主接口。若需与旧版比较，可将环境变量 `EAGLE_TEST_SCRIPT` 指向旧版脚本，再运行指定相关 Node 测试。发布文案测试同时验证附加信息字段不同于元数据描述的长度限制。CI 及普通离线测试从不运行扩展补丁、访问真实 Eagle 库或登录态 X。

## 真实浏览器、离线数据

在没有加载其他脚本扩展的临时 Edge / Chromium 配置中打开本仓库的 `tests/browser-save-flow.html`。页面显示 `PASS` 或 `FAIL`，无需登录账号。此页加载同目录上一级的发行脚本；两个模拟帖子经过真实 DOM 按钮注入、点击、预览和状态切换。所有 Eagle 请求都由内存中的接口处理，页面的内容安全策略禁止网络连接及外部图片。

通过条件：A 的两张图片分别被接受（暂未入库）和拒绝；B 在 A 等待时保存成功，预览不受 A 影响；A 的延迟回执只能确认已接受的图片，重试只提交失败的那张。总共发送四次模拟提交（A 两次、B 一次、A 重试一次），且载荷保留来源链接和原生通知标记。

该夹具不能证明实时 X 页面结构、Tampermonkey 隔离环境或真实 Eagle 下载/通知行为。上线前仍需在一次性 Eagle 测试库中对真实图片、视频和引用帖做冒烟检查。

## 拼图布局与像素回归（v3.6.9.8）

`tests/collage-layout.test.cjs` 直接检查实际脚本的布局与导出逻辑：等高/等宽原尺寸拼接、混合比例、反转、自定义行列、上限、累计整数坐标、预览更新、失败和压缩字节总上限（128 MiB）。原图每张只下载一次，逐张解码与释放；进度回调以实际完成数量计数。

`tests/browser-collage-flow.html` 使用真实浏览器 DOM、Canvas 和 PNG 编码，虚拟图片、X URL 与 Eagle API 响应，无外部网络连接。五张图片使用实际案例尺寸 652/801/1229/862/535×2048，预期原尺寸 4079×2048；七张等尺寸 1024×512 则缩至 4096×292。逐条断言预览、反转、PNG 的缝两侧像素不透明且颜色正确，并验证源图固有黑条仍为实心黑色、实际阶段计数及每张原图只请求一次。没有使用实际作者的图画或真实收藏库。

Windows 上可使用 Node 22+ 的本地临时 Edge/Chromium 配置运行全部浏览器夹具（每次启动独立无扩展浏览器；路径可替换为自己的浏览器）：

```sh
node tests/run-browser-fixtures.cjs "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
```

该程序通过本地 DevTools 接口等待夹具真实运行完成，而不是用虚拟时间跳过异步图片解码；输出 `PASS` 或 `FAIL`。浏览器测试的传输延时为人工注入，不代表真实 CDN/Eagle 性能。

## 3.7.0 回归范围

- `browser-polish-flow.html`：默认开启、保留既有关闭偏好的广告过滤、动态新增/移除标记及恢复、正文假阳性排除、三通知设置、离屏淡出但继续等回执、浮动按钮文字符号切换。
- `browser-quote-flow.html`：接收模拟 X 页面原帖结构化响应，高码率引用视频、未知视频不保存缩略图、主帖隔离、卡片下缘按钮以及来源、作者和多语言备注。
- `author-folder.test.cjs` 与 `browser-author-folder.html`：默认不读/建目录、用户选择已有根、同名异作者隔离、显示名变化复用、并发创建合并、异常不乱存、手动分类覆盖。目录操作仅在内存模拟。
- `browser-inline-source.html`：引用同一个真实公开案例的帖子 ID / 素材身份结构和合成数据，验证 inline `from @` 不是普通引用卡，真实原帖来源、混合主帖媒体、确定重复直接终态、不同多图相册图片不误判、已核验资产回执跨帖复用。未保存真实作者作品。
- `pacing.test.cjs`：正常节奏区间、HTTP 429 和 Retry-After、取消/暂停后续及 HTTP 200 无法解析时不冒称成功。
- `collage-layout.test.cjs` 与 `browser-collage-flow.html`：加入两路峰值、失败取消同伴不启动额外请求、压缩预算及真实阶段核对。浏览器像素/尺寸测试仍维持原 3.6.9.8 几何断言。

可选参数只运行指定夹具：`node tests/run-browser-fixtures.cjs "<浏览器路径>" browser-inline-source.html`。实际 X 页面和 Eagle 客户端行为仍应在一次性测试库验收；以上夹具不访问生产库。

3.7.1 的 `browser-action-layout.html` 覆盖 320/480/680px 行宽、平铺与紧凑尾组间距、原生按钮仍可用、提示位置、可键盘操作的折叠设置、旧广告偏好及原生编辑外框取样。

### 3.7.3 追加回归

- browser-lazy-video.html: 保存按钮随明确视频占位出现，不主动播放、不跨内容警告；原始高质量 MP4 / 图片 URL 与缓存预览分离；作者标签仅在设置启用时加入。
- browser-action-layout.html: 小号提示文字、Edit image 框尺寸/内边距和底边、媒体区域悬浮、不覆盖收藏工具栏、设置独立展开。
- browser-collage-flow.html: 点击保存即关闭、原图下载与 PNG 后台合成、失败无半成品、精确库回执、无自动拼图标签、规范原帖 URL。删除/复用 DOM 后继续合成并核验快照、晚到回执与禁止重复启动；原库切换时不提交；显式分类对话框也使用快照。
- browser-polish-flow.html: 提交与导入待确认只有安静动效；滚动离屏立即自然消失，回执确认独立继续。

### 3.7.4 追加回归

- browser-snapshot-quarters.html: 白色 PNG、可见媒体像素和多行内容、真实计数/状态、快照与原素材独立回执、已显示缩略图读取、作者字母分组及季度 UTC 边界、手动目录优先、切库不发送。
- author-folder.test.cjs: 多脚本姓名首字母、未知日期、同 handle 改名仍复用、新层级并发与不触碰旧目录。
- browser-action-layout.html: 中英文长短提示框内容 Range 在背景框内；四分类独立、快照按钮焦点循环。

- browser-tooltip-narrow.html: 真正 320px 浏览器视口的 4 个中英文短/长文本提示，文本边界不越黑色背景及视口。

- 3.7.4 独立复审：opacity:0/祖先隐藏、visibility:hidden、sr-only、clip-path、off-card、透明/截断文本、隐藏作者/时间/计数和隐藏媒体不进入 PNG 的绘制文字、提交备注或媒体像素。
