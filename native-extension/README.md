# Eagle X Collector 4.0.0 · Firefox / Zen migration preview

**独立扩展 / 预览版。** 3.7.4 油猴用户脚本仍在仓库，无替换、无安装、无自动禁用。4.x 使用现有收集器核心与新的浏览器扩展运行环境，不能理解成已经完成正式迁移。

## 体验

1. 在源代码根目录运行 `node native-extension/build.cjs`，输出目录为 `native-extension/dist/`。也可解压本分支提供的预览 ZIP 到独立文件夹。
2. 在 Zen / Firefox（128+）打开 `about:debugging#/runtime/this-firefox`（此 Firefox），点「临时载入附加组件」，选择输出目录的 `manifest.json`。这是未签名临时扩展，重启浏览器会卸载；不是商店版。永久安装需 Mozilla 签名/正规发布流程，本预览未签名，不建议禁用浏览器安全检查。先在测试用浏览器配置、Eagle 测试库体验。**同一个 X 标签页不要同时运行 3.7.4 用户脚本与 4.x，以免双重按钮/请求。** 自行暂停旧脚本（不需要卸载它）。原版 Eagle 扩展可保留，无需改动。
3. 刷新 X，检查原有收集按钮、齿轮、引用帖和拼图；4.x 以独立默认配置启动。选一条**完全位于当前可视区域内**的原帖，在其任意区域右键 →「保存原帖截图到 Eagle / Save native post snapshot」。当前实现不自动滚动、不拼接视口、不抓其他标签页、不强制加载敏感或懒加载媒体。截图直接由浏览器生成 PNG（不是 Canvas 重绘）。如果帖子太高或被浮层挡住，请移开浮层、滚动到完整卡片或增大浏览器窗口后再试。当前只支持 DPR 1–4，低于 1 的缩放未通过独立验收，保守拒绝；不支持自动滚动或长截图。生成的截图仍按原帖来源、作者和发布时间季度路由，并沿用 Eagle API 接受/查收逻辑；不会额外自动添加非作者标签。
4. 如需迁移设置，请在附加组件管理器中选择本扩展选项。导入由用户自己提供的旧 GM 键值 JSON（必须是实际的字符串/布尔/数字/数组/对象，不是 Tampermonkey 的特定内部编码）或本扩展导出的 `{schema:1,values:{…}}` 格式。预览版不读取或修改 Tampermonkey 私有存储，不能自动导入它的完整备份；旧脚本的配置、Eagle 库和已保存内容均保留。导入后刷新页面。用户未选中的键不会覆盖现有配置，未知键忽略，格式无效的配置拒绝。Eagle 的真实库标识可能包含本机路径，配置 JSON 请保存在本机，不要公开分享。

## 运行结构及权限

- 单一源代码：`build.cjs` 复用仓库原来的 userscript，替换其运行边界和移除重绘快照路径，遇到未知/重复转换锚点直接构建失败。不会修改 3.7.4 文件。此处原有 Eagle 相关收藏、合成、命名、去重、UI 和季度/作者目录逻辑继续复用，功能保留与浏览器实际兼容性是两个不同的结论。
- Firefox/Zen MV3 MAIN world 仅观察 X 自身已获取的有界 JSON 响应，单向传递非可信候选元数据；它没有扩展 API 或 Eagle/截图权限。隔离 content script 内使用私有 storage.local、受信用户动作和 extension runtime port。网页没有背景请求/截图 API 可调用；没有外部消息接收器。已有设置/分类面板仍为网页 DOM，可能向当前页面暴露用户打开面板时看得到的目录/标签名；本预览不应使用包含敏感内容的正式 Eagle 库。迁往扩展私有界面仍是正式发布前工作。
- 后台代理只允许固定 localhost:41595 的六种 Eagle 读取与两个写入端点，以及 pbs.twimg.com 的限定媒体 GET；拒绝重定向、任意本地端口、任意网页 URL、外部凭据或未列出的字段。视频原 URL 由 Eagle 自己下载。页面申请的主机权限仅为原脚本五个域名 + localhost 与 pbs.twimg.com；权限不包含 `<all_urls>`、浏览历史、Cookie、webRequest。Firefox/Zen 128+ 支持 MAIN world；126+ 支持 activeTab 截图。需要用户授予站点权限才能工作，权限被撤回时不回退到网页的 localStorage 或开放代理。
- 原帖截图只由原生浏览器右键菜单动作触发。使用菜单目标 ID 获取当前实际卡片、可视矩形和设备像素比，验证前后页面与卡片身份、窗口和坐标不变；限制尺寸、拒绝部分视口和非平移变换、检查边界/采样命中及卡片之外的可见绘制和小型透明指针浮层。仍需用户确认卡片完全可见且没有无关弹层，复杂网页遮挡不能承诺绝对无遗漏。调用 `captureVisibleTab(windowId,{format:"png",rect,scale})`，检测返回 PNG 尺寸。截图数据只通过两段私有扩展消息进入同一个现有保存逻辑，绝不显示到网页 DOM、写入扩展配置、发送到第三方或退回整屏截图/自绘图。Eagle 通知与原脚本相同，仅表示 API 请求、不能伪造原生下载进度。
- Firefox/Zen 特有实现，Chrome/Edge 暂不支持该矩形 API 与 MAIN/隔离桥的同等验证。4.x 网络加速路线图另议，不包含在本迁移预览。

## 验收与发布限制

```sh
node tools/verify.cjs
node tools/verify.cjs --browser
node native-extension/build.cjs
python native-extension/test-native-gecko.py /path/to/zen-or-firefox
```

Node 测试覆盖来源/端口白名单（包括 card_img）、旧配置显式 OFF、矩形/DPR、拒绝全屏回退、分类等待与提交失败状态，以及生成构建不存在旧重绘函数。原有 3.x Edge 测试检验原始功能核心；它们不能替代新扩展的独立浏览器/真实 Eagle 验收。另有本地合成 Gecko fixture，使用一次性 profile 和动态本地模拟服务器（Python 需 Pillow）；不打开真实 X 或生产 Eagle。2026-12-27 在 Zen 1.28b / Gecko 162 的独立新标签页已验证：无 GM/适配器页面暴露，拒绝网页合成点击，原图 orig 与精确链接提交，真正浏览器原生 352×230 PNG 在非零滚动位置导入，颜色验证卡片媒体/引用区域，邻帖与外部背景颜色未包含，并拒绝 4×4 像素 pointer-events:none 浮层、旋转与部分可见卡片。低于 1 的 DPR 未完成验证，当前保守拒绝。真实生产 X、Eagle 与官方扩展共存尚未验收。正式发布前至少须验证真实 Zen/Firefox X 时间线与详情、两套扩展同时存在但同一页仅运行一个收集器、图片/视频/GIF/引用懒加载/多图拼接、去重与导入档案、真实 Eagle 预览确认/目录路由以及长期稳定性。目前无正式签名、商店分发或原生 Eagle 每文件下载速度回调。

## 来源与许可

原始用户脚本：Frostleaf0929 / Eagle-media-collector，保留仓库 MIT LICENSE 和原版权信息；构建输出包含 LICENSE 与 ATTRIBUTION.txt。没有复制、修改、重新发布 Eagle 官方扩展的代码或品牌资源，亦不冒充 X/Eagle 官方。官方 Eagle 扩展可独立保留，官方帮助见 [Eagle Web API](https://developer.eagle.cool/web-api)。仅本用户有权在其允许的场景保存显示内容；不要未经授权传播截图或作品。

参考：[Firefox 126](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/126)、[Firefox 128](https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/128)、[captureVisibleTab](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/captureVisibleTab)、[ImageDetails.rect](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/extensionTypes/ImageDetails)、[menus.getTargetElement](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/menus/getTargetElement)、[MV3 content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts)。
