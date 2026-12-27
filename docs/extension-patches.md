# 可选：Eagle 官方扩展原图拖拽补丁

此功能独立于 [用户脚本](../README.md)。用户脚本使用 Eagle 本地 API，无需安装补丁。补丁只对用户自带的官方扩展副本增加「拖拽时获取原图」开关，不重新分发 Eagle 的代码，不改变已安装原版。

## 兼容依据与安全边界

| 工具 | 历史锚点依据 | 当前验证 |
| --- | --- | --- |
| `patches/patch-edge-extension.js` | Edge 3.1.26 / MV3 的 `background-v3.js`；源码还处理 3.1.30 manifest 形式 | 运行语法检查；不等于新版扩展安装验证 |
| `patches/patch-zen-extension.js` | Zen 3.1.19 / MV2，使用本身特定的代码布局 | 同上 |

补丁按原扩展中的字符串锚点调整 URL 规则、设置及拖拽路径。扩展升级后锚点可能失效：脚本先在 staging 副本操作，失败返回非零、保留 staging（不要加载），不替换现有输出目录；成功则用已校验的 staging 串行替换输出目录，异常尝试回滚。不要为兼容新版本而猜测锚点。官方扩展没有公开用于本项目直接推送原生下载速度的接口。

运行前确保已关闭或备份自己先前生成的调试副本。只使用正版官方扩展来源；生成目录、XPI/CRX 以及 Eagle 原有代码不得提交到 Git。

## Edge / Chromium

仓库根目录执行：

```sh
node patches/patch-edge-extension.js
# 或明确指定已解压的官方扩展路径
node patches/patch-edge-extension.js "/path/to/unpacked-official-extension"
```

该脚本可能查找本机 Edge/Chrome/Brave 的 Windows 扩展目录。结果在 `patches/eagle-original-drag-clean/`；只有报告成功后，在 `edge://extensions/` 开发人员模式加载这个副本，并在明确需要时启用开关。注意避免官方版和补丁版重复处理拖拽。回滚只移除你加载的补丁副本，不移除商店原版。

## Zen / Firefox

1. 将已安装官方 Eagle XPI 的内容解压到 `patches/zen-eagle-ext/`，根目录须有 `manifest.json`。
2. 在仓库根目录运行 `node patches/patch-zen-extension.js`。
3. 成功输出 `patches/zen-eagle-original-drag/`。在适用的浏览器调试界面临时加载其 `manifest.json`，或按浏览器官方签名/分发流程安装。无签名的永久安装可能不受支持，勿绕过签名保护；临时扩展通常在浏览器重启后移除。

打包采用 ZIP 标准路径分隔符，`manifest.json` 必须位于压缩包根目录。参考 [Mozilla 扩展签名说明](https://blog.mozilla.org/addons/2016/07/29/extension-signing-availability-of-unbranded-builds/) 与对应浏览器当前官方文档。原版扩展不受本脚本影响。

## 维护

自动检查只做补丁 JS 语法校验，不运行复制、搜索、覆盖或实际加载扩展。锚点命中数量、真实版本兼容及拖拽结果须在明确授权的官方扩展副本和隔离 Eagle 测试库中验证。历史源码与提交保留了原排查细节。
