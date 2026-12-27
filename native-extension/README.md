# Eagle X Collector 4.0.1 · Firefox / Zen migration preview

**独立扩展 / 未签名预览版。** 3.7.4 油猴用户脚本与 Eagle 官方拖拽扩展保持独立、未修改，4.x 不是已完全验收的正式替代品。

## 安装 / 使用

1. 解压本预览 ZIP 到独立目录，或在仓库根目录运行 `node native-extension/build.cjs`，生成 `native-extension/dist/`。Zen / Firefox（128+）打开 `about:debugging#/runtime/this-firefox` →「临时载入附加组件」→ 选择目录中的 `manifest.json`。这是临时未签名扩展，重启浏览器可能卸载；永久分发需要正规 Mozilla 签名/发布流程，不关闭浏览器安全检查。先使用测试 Eagle 库。
2. 加载 4.x 前暂停**仅本项目 3.7.4 油猴脚本**，不要卸载 Tampermonkey 中其他脚本，也不要禁用 Eagle 原版/Original Drag 扩展。4.x 的扩展 ID 独立，原版 Eagle 官方拖动原图功能不由 4.x 接管，也未复制或修改其代码。
3. 原帖截图：**在原帖顶部/正文/图片或引用内容内右键 → 单一「保存原帖截图到 Eagle」项，立即截图保存**。也可鼠标悬停目标帖后使用扩展快捷键 `Alt+Shift+S`（若浏览器快捷键冲突需在扩展管理中配置），或点击浏览器扩展工具栏图标使用最近悬停/详情页唯一原帖。后续在同一个已获浏览器 `activeTab` 授权的标签页单击帖尾相机图标即可直接截图。首次普通网页按钮不能授予浏览器截图权限；此时会给出明确指引，不会发送 PNG 或退回自绘。
4. 截图是完整选中卡片的**真实浏览器 PNG**。保留原有引文、翻译与媒体显示。原帖顶部和完整宽度须可见；帖子可以比窗口长，浏览器能直接生成下方同一张卡片的真实像素，**不自动滚动、不强制加载媒体、不拼接页面**。如果顶部被固定导航遮挡，先滚动到顶部可见；关闭大图/视频查看器与无关弹层、页面缩放恢复正常（DPR 1–4）。内嵌裁切、旋转、遮挡或超尺寸时保守拒绝。用户须确认卡片边缘没有无关内容；复杂网页遮挡不能保证所有情形均可检测。
5. 截图不打开分类弹窗，直接按已配置的自动作者归档（根目录 / A-Z 或 Others / 作者 / 原帖发布日期季度）或明确记住的上次目录；无选定目录则 Eagle 默认未分类。如果记住的目录不存在当前库或自动归档缺根目录，会明确拒绝、不会静默改投其他目录。普通媒体保留原有分类选择。导入与入库确认分离：接受后显示「快照入库中…」，核实真实 PNG 记录后显示「快照已入库 · 目录路径」及「打开」按钮，未确认不报成功。目录与设置不一致会提示实际目录；API 故障留存已确认目录，不自动删除、不会盲目重建。
6. 齿轮保留收藏设置，亦可在扩展管理器进入「选项」。齿轮内的快捷入口包含截图、保存本帖媒体、拼接本帖图片；原 `Alt+Shift+G` 拼图快捷键保留。浏览器的原帖右键菜单只保留单一截图项，避免需要展开二级菜单。
7. 配置：4.x 独立配置，不读取或修改 Tampermonkey 私有存储。若此前用过 4.0.0，最好先从该扩展选项导出配置 JSON，再加载新版并验证设置仍在；临时附加组件卸载/重载可能影响储存，必要时在 4.0.1 选项导入。可导入用户手动提供的旧 GM 实际键值 JSON 或扩展导出的 `{schema:1,values:{…}}` 格式；未知键忽略、只覆盖列出的有效键。配置含本机 Eagle 库标识或路径，请不要公开。重新加载 X 后生效。

## 自动归档 4.0.1 修复

4.0.0 使用页面领域 Web Locks，Firefox 内容脚本可能报 `Permission denied to access property "then"`（Mozilla [Bug 1873028](https://bugzilla.mozilla.org/show_bug.cgi?id=1873028)）。4.0.1 移除三个页面 Web Locks 入口，改由扩展私有后台端口队列按库标识、父目录与作者/季度串行协调。同一归档路径并发仍先读取、确认创建回执、验证库身份，不重建已经存在或空置的合格目录。若锁持有者中途断开或创建回执丢失，同一路径停止自动重试，提示先核对 Eagle 后重载扩展；没有自动删除、移动、回滚。写入失败但目录已确认的情况，明确目录保留和入库未确认。

## 边界与权限

复用唯一原用户脚本源，构建替换 GM 运行边界、归档协调及快照流程，不修改 3.7.4 文件。MAIN world 仅观察已由页面获取的有界元数据，单向流到隔离脚本；不是权限代理。后台固定 Eagle `localhost:41595` 允许端点，和限定 pbs.twimg.com 的媒体读取，拒绝任意端口/路径/跳转/其他网站；不请求 `<all_urls>`、浏览历史、Cookie、webRequest。只由原生浏览器菜单/命令/工具栏或受信真实相机点击（复用当前标签页已有授权）进入截图流程。前后校验同一标签和同一卡片坐标。实际 PNG 不进入页面 DOM 或扩展存储，不向第三方发送。目录选择/设置原 UI 仍在网页 DOM，这与油猴版一致；正式发布前还要迁入私有设置 UI。仅在测试库或用户愿意保存的内容场景体验。

原帖截图使用 Firefox `tabs.captureVisibleTab(windowId,{format:"png",rect,scale})`。原图收藏和 PNG 拼图继续使用原功能逻辑，原生 Eagle 每文件下载速度/官方实时预览仍无公开 API（不是 4.x 迁移即可解决）。详细功能对照见 [PARITY.md](PARITY.md)。

## 已验证

```sh
node tools/verify.cjs --browser
node native-extension/build.cjs
python native-extension/test-native-gecko.py /path/to/zen-or-firefox
```

61 Node + 11 早期 Edge 真实浏览器合成 fixture，另有实际 Zen 1.28b / Gecko 162 一次性配置与本地模拟 Eagle 端点（Python 需 Pillow）：
- 双标签页真实原图请求到同一作者/季度，仅创建 F、作者、2026-Q1 三个目录，两项原图 URL 仍为 `name=orig`，并用同一路由。
- 新标签页未经浏览器截图授权，相机单击拒绝且没有写入；单层右键真实截图，不弹分类窗口；截图实际 PNG 记录、真实目录路径与打开按钮出现；同标签页授权后真实点击相机成功。
- 引用区右键得外层原帖，352×250 非零滚动原生 PNG；352×1250 完整长帖包含真实视口下方色块 22,000 像素，不包含相邻卡片或外部背景，滚动值不变。检测拒绝 pointer-events:none 外部小遮挡、旋转、隐藏原帖顶部。
- 未实际访问真实 X、用户 Eagle 库或官方扩展生产配置。真实账户、图像/视频/多文件/懒加载及正式共存验收尚需用户自愿体验。DPR 低于 1 保守拒绝。本地测试生成合成证明图片，非真实 X 私人内容。

## 许可与参考

原始脚本 Frostleaf0929 / Eagle-media-collector，MIT，构建包保留 LICENSE 与 ATTRIBUTION。无 Eagle 官方扩展代码或官方品牌资源拷贝，非 X/Eagle 官方扩展。用户须仅保存有权保存的内容，不未经授权传播截图。参考 [Eagle 官方 Web API](https://developer.eagle.cool/web-api)、[activeTab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/activeTab_permission)、[captureVisibleTab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab)、[ImageDetails.rect](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/extensionTypes/ImageDetails)、[commands](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/commands)、[Firefox 128](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/128)。
