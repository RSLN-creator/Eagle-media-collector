# 保存流程回归

从仓库根目录执行（无需下载依赖）：

```sh
node --test tests/save-flow.test.cjs
node --check save-twitter-media-to-eagle.user.js
node docs/check-userscript-metadata.js
node docs/check-greasy-fork-description.js
```

Node 测试运行真实用户脚本的保存、确认与延迟入库逻辑，在内存中替代宿主接口。若需与旧版比较，可将环境变量 `EAGLE_TEST_SCRIPT` 指向旧版脚本，再运行同一条测试命令。

## 真实浏览器、离线数据

在没有加载其他脚本扩展的临时 Edge / Chromium 配置中打开本仓库的 `tests/browser-save-flow.html`。页面显示 `PASS` 或 `FAIL`，无需登录账号。此页加载同目录上一级的发行脚本；两个模拟帖子经过真实 DOM 按钮注入、点击、预览和状态切换。所有 Eagle 请求都由内存中的接口处理，页面的内容安全策略禁止网络连接及外部图片。

通过条件：A 的两张图片分别被接受（暂未入库）和拒绝；B 在 A 等待时保存成功，预览不受 A 影响；A 的延迟回执只能确认已接受的图片，重试只提交失败的那张。总共发送四次模拟提交（A 两次、B 一次、A 重试一次），且载荷保留来源链接和原生通知标记。

该夹具不能证明实时 X 页面结构、Tampermonkey 隔离环境或真实 Eagle 下载/通知行为。上线前仍需在一次性 Eagle 测试库中对真实图片、视频和引用帖做冒烟检查。
