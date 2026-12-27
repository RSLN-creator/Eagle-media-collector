# Greasy Fork 发布说明与文案（仅供有权发布者使用）

此 fork 的维护入口是 GitHub Raw；不要自行发布到原作者 Greasy Fork 页面，也不能假定相关页面已同步本 fork。若有明确授权，使用下列规范。原排查过程见 [历史记录](greasy-fork-history.md)。

## 元数据与更新

Greasy Fork 的新建表单有 description 输入框；更新表单从脚本代码元数据取 `@description`，较长的用户说明应写入「附加信息」。名称/描述分别限 100/500 字符，`additional_info` 限 50,000 字符并可使用 Markdown。每种 `@name:xx` 应有同语言 `@description:xx`；不要断行或随意更改脚本名称/namespace。当前脚本英文基础 + zh-CN 已固定，详见 [发行文件头](../save-twitter-media-to-eagle.user.js)。

验证：

```sh
node tools/verify.cjs
```

元数据检查同时确认名称/描述长度、单行、语言配对、检测风险。此页校验的是下面独立的多行附加信息，而不是把它当作 500 字符的元数据描述。

## 附加信息

以下为当前 fork 的简短可复制说明，发布时要核对目标渠道和版本。

```text
一键收藏 X/Twitter 的原图、原视频至 Eagle。支持引用帖单独保存、原图拼图、选中帖可见内容快照、手动分类、作者分组与季度归档、明确广告过滤和三档通知。

需要运行 Eagle 与兼容的用户脚本管理器。懒视频地址未就绪时请手动加载；只有实际库回执确认后才会报告成功。原生下载速度由客户端决定；不绕过内容警告。快照是已显示内容的重绘，不含隐藏内容。

当前 fork 的安装、设置、完整限制与版本记录：https://github.com/RSLN-creator/Eagle-media-collector
```

单一真实用户指南见 [README](../README.md)。修改功能后只更新此短摘要与由元数据检查控制的字段；不要复制一整份逐渐过时的 README。
