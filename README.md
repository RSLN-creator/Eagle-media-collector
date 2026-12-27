# Eagle Media Collector

一键把 X / Twitter 的原图、原视频、拼图及所选帖子的可见内容快照保存到 [Eagle](https://eagle.cool/)，无需手动先下载文件。此仓库是 [Frostleaf0929/Eagle-media-collector](https://github.com/Frostleaf0929/Eagle-media-collector) 的 **RSLN-creator 维护 fork**。

**当前版本：3.7.4** · [版本记录](docs/CHANGELOG.md) · [已知限制](docs/open-issues.md)

[安装当前 fork 用户脚本](https://raw.githubusercontent.com/RSLN-creator/Eagle-media-collector/main/save-twitter-media-to-eagle.user.js) · [反馈此 fork 的问题](https://github.com/RSLN-creator/Eagle-media-collector/issues)

## 安装与首次使用

1. 安装并打开 Eagle，确认其本地 Web API 可用（`http://localhost:41595`）。
2. 安装 [Tampermonkey](https://www.tampermonkey.net/) 或兼容的用户脚本管理器。
3. 点上方 **安装当前 fork 用户脚本**；若未打开安装界面，可在管理器中选择「从 URL 安装」，粘贴该 Raw 链接。
4. 刷新 X，点帖子操作栏中 Eagle 图标保存；右侧齿轮打开设置。首次使用建议直接保存一张图片并在 Eagle 库中核对。

**只启用一份脚本。** 上游、早期本地版和 Greasy Fork 版可能有不同脚本标识或更新来源；切换前记下设置与归档根目录，禁用重复副本，确认管理器的更新来源仍为本 fork。此 fork 保留原 `@namespace` 及版权署名，避免无故重置设置。`main` 是此 fork 的维护入口，不代表上游或 Greasy Fork 已发布同版本。回退请选用此前已验证的 [GitHub 提交](https://github.com/RSLN-creator/Eagle-media-collector/commits/main/) 对应 Raw 文件，不要同时启用多个版本。

## 主要操作

| 我想做什么 | 怎么做 |
| --- | --- |
| 保存原图 / 视频 / GIF | 点 Eagle 图标；原图使用 `name=orig`，视频选择已获得的可靠高码率 MP4。若提示「请先加载视频」，手动打开或播放后再试；不会代为播放、解锁或把封面当视频。 |
| 单独保存引用帖素材 | 将指针移到引用卡的右下区域，打开引用帖收藏选项后点单独保存；未能确认原素材地址时等待。普通收藏不混入引用卡外来素材。 |
| 拼接多张原图 | 在帖子图片区域悬停点拼图，或 `Alt+Shift+G`。预览可选横排、竖排、网格或自定义列数、反转顺序；后台获取原图合成 PNG，保存后窗口立即关闭。大尺寸受画布及内存上限保护。 |
| 保存可见内容快照 | 在选中帖设置中点「保存本帖可见内容快照」，或将焦点/指针置于帖上按 `Alt+Shift+S`。纯文字帖也可用；生成白色重绘 PNG，独立于原图和拼图，包含已确认的作者、可见正文、可见计数和媒体、捕获日期及来源。 |
| 选择文件夹、标签和备注 | 打开「保存前选择文件夹」，可手动指定；作者自动归档开启后仍以手选为先。 |
| 打开已确认的 Eagle 收藏 | 保存后开启相应设置时可跳转；默认不会抢占焦点。 |

## 设置

齿轮 / Tampermonkey 菜单均可打开设置。四个分区可独立展开：

| 分区 | 主要选项 / 默认行为 |
| --- | --- |
| 浏览与收藏 | 原图和视频均开启；引用帖可单独存；防重复下载默认开启；明确广告标记默认隐藏（保留用户已有的关闭选择）；点赞、自动打开 Eagle 默认关闭。 |
| 界面与通知 | 浅色面板、中文操作提示；网页自绘 / Eagle 原生 / 两者三档，默认两者；网页预览使用已解码的小图/视频帧，离屏后隐藏，后台入库确认继续。 |
| 归档与标签 | 自动按作者归档和添加作者标签均默认关闭；开启归档须选已有根目录，可分别关闭首字母/季度分组。标签仅来自作者选项与手动选择，不自动附加拼图/快照标签。 |
| 命名与备注 | 自定义模板；原文和翻译独立保留；多文件自动加序号。 |

默认归档结构（仅在启用作者归档后）：

```text
你选的已有根目录/
  A ... Z 或 Others/
    显示名 (@handle)/
      YYYY-Qn/
        文件
```

同一 @handle 复用已确认作者目录；季度按原帖发布时间的 UTC 计算，不能确认时归入「未知发布日期」。不修改或迁移历史文件。Eagle 原生侧栏的排序使用客户端自己的功能。

<details>
<summary>文件名模板占位符</summary>

| 占位符 | 含义 |
| --- | --- |
| `{user-name}` | 显示名 |
| `{user-id}` | 用户名（handle） |
| `{status-id}` | 原帖 ID |
| `{date-time}` | 时间 |
| `{full-text}` | 正文 |
| `{file-name}` | 原文件名 |
| `{file-type}` | 扩展名 |

</details>

## 保存状态与边界

- **提交不等于入库。** Eagle API 接受后仍等待实际库回执。只有确认为同一素材或存在可靠原收藏证据时显示成功/已存在；等待超时后请查看 Eagle，勿认为一定已入库或盲目重复保存。不会凭裸首页链接或同名文件推断重复。
- **优先保证原始素材与来源。** 原图/视频链接、原帖及可以确认的媒体序号分别记录；缺少可靠地址时等待。快照只是当前可见内容的重绘，不是浏览器原生截图，不包含隐藏正文或未解锁素材。
- **不能伪造原生进度。** 页面预览可以很快出现，但 Eagle 官方 API 未公开逐文件速度/字节进度回调，原生通知由 Eagle 客户端决定。HLS / m3u8 也不会当作可直接导入的 MP4 文件。
- **真实环境验收仍需要实际操作。** 自动化使用合成页面、模拟 Eagle 库进行；不能替代真实 X 帖子、浏览器扩展及 Eagle 客户端的端到端验证。支持 X/Twitter 和脚本元数据列出的镜像域名，不保证不同站点、版本的所有结构一致。具体待办见 [长期问题](docs/open-issues.md)。

## 项目结构与维护

| 入口 | 用途 |
| --- | --- |
| [用户脚本](save-twitter-media-to-eagle.user.js) | 单文件直接安装，无需构建、无运行时第三方依赖 |
| [可选扩展补丁](docs/extension-patches.md) | 仅为特定版本的 Eagle 官方浏览器扩展添加原图拖拽开关；独立于用户脚本，不是首次使用的必需步骤 |
| [源码架构](docs/ARCHITECTURE.md) | 模块职责、数据流、关键状态和可维护性评价 |
| [开发与维护](docs/MAINTENANCE.md) | 测试、分支、发布、兼容性及长期维护边界 |
| [测试说明](tests/README.md) | 单元 / 离线浏览器验收范围 |
| [版本记录](docs/CHANGELOG.md) | 各次 3.x 变更、历史发布边界 |
| [长期问题](docs/open-issues.md) | 未完成事项、下一步验证条件，4.0 计划单列 |

开发者在仓库根目录使用 Node.js 22 或更新的兼容 LTS 运行：

```sh
node tools/verify.cjs
node tools/verify.cjs --browser
```

第一条无需账号、浏览器或网络依赖，第二条额外运行本机 Edge/Chromium 离线场景；指定浏览器、贡献建议及真实验收见[维护指南](docs/MAINTENANCE.md)。

## 许可与致谢

[MIT](LICENSE)。原作者 Frostleaf0929，原项目 README 记录 DSH（DeepSeek Harness）在早期用户脚本与补丁开发中的贡献；RSLN-creator fork 后续迭代见 Git 历史。感谢 Eagle 和 Twitter Media Downloader 项目的交互参考。可选补丁不重新分发 Eagle 的专有扩展代码。
