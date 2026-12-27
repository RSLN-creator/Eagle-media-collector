# 保存流程回归

从仓库根目录执行（无需下载依赖）：

```sh
node --test tests/save-flow.test.cjs
node --test tests/collage-layout.test.cjs
node --check save-twitter-media-to-eagle.user.js
node docs/check-userscript-metadata.js
node docs/check-greasy-fork-description.js
```

Node 测试运行真实用户脚本的保存、确认与延迟入库逻辑，在内存中替代宿主接口。若需与旧版比较，可将环境变量 `EAGLE_TEST_SCRIPT` 指向旧版脚本，再运行同一条测试命令。

## 真实浏览器、离线数据

在没有加载其他脚本扩展的临时 Edge / Chromium 配置中打开本仓库的 `tests/browser-save-flow.html`。页面显示 `PASS` 或 `FAIL`，无需登录账号。此页加载同目录上一级的发行脚本；两个模拟帖子经过真实 DOM 按钮注入、点击、预览和状态切换。所有 Eagle 请求都由内存中的接口处理，页面的内容安全策略禁止网络连接及外部图片。

通过条件：A 的两张图片分别被接受（暂未入库）和拒绝；B 在 A 等待时保存成功，预览不受 A 影响；A 的延迟回执只能确认已接受的图片，重试只提交失败的那张。总共发送四次模拟提交（A 两次、B 一次、A 重试一次），且载荷保留来源链接和原生通知标记。

该夹具不能证明实时 X 页面结构、Tampermonkey 隔离环境或真实 Eagle 下载/通知行为。上线前仍需在一次性 Eagle 测试库中对真实图片、视频和引用帖做冒烟检查。

## 拼图布局与像素回归（v3.6.9.8）

`tests/collage-layout.test.cjs` 直接检查实际脚本的布局与导出逻辑：等高/等宽原尺寸拼接、混合比例、反转、自定义行列、上限、累计整数坐标、预览更新、失败和压缩字节总上限（128 MiB）。原图每张只下载一次，逐张解码与释放；进度回调以实际完成数量计数。

`tests/browser-collage-flow.html` 使用真实浏览器 DOM、Canvas 和 PNG 编码，虚拟图片、X URL 与 Eagle API 响应，无外部网络连接。五张图片使用实际案例尺寸 652/801/1229/862/535×2048，预期原尺寸 4079×2048；七张等尺寸 1024×512 则缩至 4096×292。逐条断言预览、反转、PNG 的缝两侧像素不透明且颜色正确，并验证源图固有黑条仍为实心黑色、实际阶段计数及每张原图只请求一次。没有使用实际作者的图画或真实收藏库。

Windows 上可使用 Node 22+ 的本地临时 Edge/Chromium 配置运行两个浏览器夹具（每次启动独立无扩展浏览器；路径可替换为自己的浏览器）：

```sh
node tests/run-browser-fixtures.cjs "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
```

该程序通过本地 DevTools 接口等待夹具真实运行完成，而不是用虚拟时间跳过异步图片解码；输出 `PASS` 或 `FAIL`。浏览器测试的传输延时为人工注入，不代表真实 CDN/Eagle 性能。
