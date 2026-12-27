# 源码架构与维护性评价

## 结论

当前选择 **保留单文件、划清职责、先把回归固定下来**。`save-twitter-media-to-eagle.user.js` 是直接安装的发行文件（3.7.4 约 6,250 行、310 KiB），不是构建产物。单文件使更新、回退和用户脚本管理器加载非常简单，贸然拆成多个运行时脚本反而会引入跨模块加载、注入隔离与发布完整性风险。

主要技术债是 IIFE 内共享状态较多：X DOM/网络解析、Eagle 库身份与回执、异步保存工作和界面共用一批闭包。已有真实脚本的 VM + 浏览器夹具，适合逐区做小提取，而不是一次重写。以下编号与源码注释对应，用函数名查找比固定行号更可靠。

## 固定入口与依赖方向

```text
X 已渲染 DOM / 页面已接收的网络数据
    -> 原帖/媒体身份、用户设置
    -> 原始媒体计划 / 拼图任务 / 可见快照
    -> 命名、备注、分类、作者归档
    -> Eagle 本地 API 与有界提交队列
    -> 真实库回执、去重索引
    -> 当前按钮/通知更新（UI 不是回执来源）
```

| 源码区块 | 入口 / 关键函数 | 职责与维护边界 |
| --- | --- | --- |
| 00 基础与设置 | `DEFAULTS`、`getCfg`、`setCfg`、`notificationMode` | 用户配置和兼容默认值；保持现有键和值。 |
| 01 网络与媒体 | `installNetworkHooks`、`harvest`、`harvestOwnedMedia`、`scanPerformance` | 只观察页面已有数据，缓存已知 URL/原帖元数据，不主动请求隐藏内容。 |
| 02 帖子与来源 | `parseStatusHref`、`refreshQuoteScopes`、`collectMedia`、`attributedTarget`、`publishedDateFor` | DOM 所有权、引用隔离、懒加载状态、准确来源与原帖 UTC 发布时间。 |
| 03 Eagle API | `apiGet`、`apiPost`、`paceSubmission`、`saveToEagle` | 固定本地入口、HTTP/JSON 语义、节奏、429 退避、任务载荷。 |
| 04 命名 | `buildName`、`targetFileName` | 文件名模板、清洗、序号和长度。 |
| 05 索引与去重 | `ensureCurrentLibrary`、`indexItem`、`refreshLibrary`、`exactAssetReceipt`、`dedupCandidate` | 当前库身份、有效条目索引、实证去重、普通素材/拼图/快照分离。 |
| 06 样式 | `CSS`、`injectCSS` | 作用域样式、悬浮控件、面板、可访问性、焦点与响应式。 |
| 07 按钮及反馈 | `readNativeButtonMetrics`、`beginSavePreview`、`injectOneArticle`、`syncButton` | DOM 注入、原生布局测量、已解码预览、按当前任务更新反馈。 |
| 08 原始素材保存与回执 | `handleClick`、`doSaveAll`、`submitOne`、`confirmAll`、`trackPendingSaveEntries` | 点击后的计划、逐项提交、等待与延迟回执、失败和重试边界。 |
| 09 拼图 | `openCollagePreview`、`planCollageLayout`、`composeCollage`、`submitCollage` | 可撤换预览、原图布局/内存预算、独立后台任务、PNG 入库。 |
| 10 可见内容快照 | `captureVisiblePost`、`snapshotClipBounds`、`snapshotVisibleText`、`renderVisibleSnapshot`、`saveVisibleSnapshot` | 可见范围过滤、尺寸限制、缩略图重绘、派生物识别和原始素材独立回执。 |
| 11 设置 | `openSettingsPanel` | 设置分组、持久化、对话框键盘操作。 |
| 12 分类及目录 | `prepareSaveExtra`、`ensureGroupedAuthorFolder`、`ensureArchiveChild`、`openCategoryPanel` | 目录验证、同 handle 复用、UTC 季度、手选优先、标签和备注。 |
| 13 启动与诊断 | `boot`、`scheduleMediaScan`、`registerMenu` | 增量观察、回收/同步与入口。测试接口只在列出的离线文件夹具中开放。 |

## 关键状态所有权

- 页面数据缓存：`mediaIdToUrl`、`postMediaById`、`postAuthorById`、`postPublishedById`、`tweetOriginalById`。来源必须关联精确原帖 ID；缺失不能推断完整相册。
- Eagle 库：`library.identity`、`library.epoch` 和索引、`assetReceipts`、`snapshotReceiptIds`。切换库必须失效内存索引及旧任务回执；历史候选按当前库重新验证。
- 保存：`submitTail` / `queuedSubmissions`、`pendingSaveGroups`。同一标签页提交有界调度；接受状态不等于完成；超时不伪造成功，不自动重放可能已执行的写请求。
- 派生任务：`busyCollageIds` / `pendingCollageIds`、`snapshotJobs` / `snapshotPending`；固定来源、作者、备注、布局和库 epoch。DOM 离屏、回收不能改变载荷。
- 界面：`savePreviewSeq` 划定当前预览所有权；晚到回执只能更新自己的 UI，不可覆盖后续点击。界面消失不是取消实际写入。
- 目录：`authorFolderJobs`、`groupedAuthorJobs`、`quarterFolderJobs`。创建前验根和库身份；新归档不得移动、重命名或删除旧文件夹；手选优先。

### 状态转换

`待加载（无可靠素材） → 可保存 → 提交 → 等真实回执 → 已确认 / 已存在 / 未确认 / 失败`。

一批媒体可部分失败，应逐项跟踪；不得把接受队列、文件名或相似图片当作同一资产的证明。精确媒体 URL / post + ordinal / 已验证回执可以支撑去重；规范原帖链接必须可用且不拿自定义 hash 碰运气。历史记录缺证据时保守处理。

## 重构次序（评估，不等于已完成）

| 优先级 | 方向 | 验收条件 |
| --- | --- | --- |
| P0 | 修复错存、漏存、错误成功、隐私越界、切库问题；保持原使用路径可回滚 | 真实反例先变最小离线夹具；旧版红、新版绿；全套回归 |
| P1 | 分离重复的纯几何/命名/来源归一规则；一次只改一个帮助函数群 | 不改入口、元数据、设置键、载荷格式；针对测试 + 全套回归 |
| P2 | 收拢生命周期/异步状态管理，减少跨区隐式读写；先描述所有者再小提取 | 并发、过期回执、DOM 回收、库切换仍可复现和通过 |
| P3 | 若实际变更成本持续高，再评估源码分文件 + 可复现打包 | 必须保留一个可直接安装、无额外运行时加载的 `.user.js`；先验证产物一致性 |

本轮维护仅整理源码导航注释、文档和工具/测试入口，不改变用户脚本行为或版本。补丁工具是另一条独立边界，见 [扩展补丁说明](extension-patches.md)。
