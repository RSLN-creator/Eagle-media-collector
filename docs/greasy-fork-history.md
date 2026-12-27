# Greasy Fork 历史排查记录

> 原项目历史文档保留，反映当时的发布流程与上游链接，不是本 fork 的现行安装说明。当前规范见 [发布说明](greasy-fork-description.md)。


Greasy Fork 支持在 <https://greasyfork.org/zh-CN/import> 里粘贴 Raw 链接来导入脚本。
本仓库曾因本地化元数据触发它的语言校验而被拒绝，**根因已查清、已处置、并已实测通过导入**。
下面完整记录排查过程，供遇到同类问题的人参考。
Tampermonkey 直接用 Raw 链接安装**从未受影响**。

### 现象

```text
以下脚本无法导入：
https://raw.githubusercontent.com/Frostleaf0929/Eagle-media-collector/main/save-twitter-media-to-eagle.user.js
- @description:zh-TW不能为空字符, @description:ja不能为空字符
```

### 已经排查掉的

| 假设 | 验证方式 | 结论 |
| --- | --- | --- |
| 脚本没写 `@description:zh-TW` / `@description:ja` | 解析脚本头 | **不成立**——两条都在（`3.2.1` 起） |
| 推送到 GitHub 失败，Greasy Fork 拿到旧文件 | 比对 `git rev-parse HEAD` 与 `origin/main`，再 `git show HEAD:` 读提交里的内容 | **不成立**——两者同为 `cd28668`，两行都在 |
| 是 GitHub CDN 缓存 | Raw 链接后加 `?v=3.2.1` 重试 | **不成立**——报错完全一样 |
| 语言码写法不符合规定 | 对照 [元信息字段文档](https://greasyfork.org/zh-CN/help/meta-keys) | **不成立**——它规定 `@description:XX-YY`，`ja` 与 `zh-TW` 都合式 |
| 代码被压缩混淆导致解析失败 | 检查最长代码行 | **不成立**——最长 606 字符 |

### 根因（已从 Greasy Fork 源码查出）

Greasy Fork 是开源的，拒绝逻辑在 [greasyfork-org/greasyfork](https://github.com/greasyfork-org/greasyfork) 里，
由三处代码共同造成：

**① 硬规则：有本地化名称就必须有同语言的本地化描述**

`app/models/script.rb` 第 130-143 行：

```ruby
# Every locale that provides a name must have a description that's different than the name
validate do |script|
  localized_names.each do |ln|
    matching_description = localized_descriptions.find { |ld| ld.locale == ln.locale }
    validation_key = LocalizedScriptAttribute.localized_meta_key(:description, ln.locale, false)
    if matching_description.nil?
      script.errors.add(validation_key, I18n.t('errors.messages.blank'))
```

`localized_meta_key`（`app/models/localized_script_attribute.rb` 第 17-19 行）拼出的键
正是 `@description:` + 语言码，所以报错文本就是 `@description:zh-TW不能为空字符`。

**② 默认语言那一项会被刻意跳过**

`app/models/script.rb` 第 832-833 行：

```ruby
# Ignore if we match the default locale
next if meta_locale == locale
```

如果某个语言恰好等于脚本的「默认语言」，那它的描述**不会**单独建档。

**③ 默认语言由语言检测猜出来**

`app/models/concerns/detects_locale.rb`：

```ruby
dl_lang_code = DetectLanguage.detect_code(ft[0...1000])   # 只看前 1000 字符
```

拿脚本**前 1000 字符**丢给 DetectLanguage 服务猜，猜不出才回退英文。

### 为什么本项目会踩中

本脚本曾同时提供 `@name:zh-TW`、`@name:ja` 及其对应描述。而它前 1000 字符里
含有 **65 个日文假名**（来自 `@name:ja` 与 `@description:ja`），足以让检测器
把脚本判为 `ja` —— 于是 `ja` 落入 ② 的跳过分支，触发 ① 的报错。

> 值得记一笔：第一次「补上 zh-TW / ja 描述」的修复（提交 `cd28668`）
> **在语言检测眼里反而加重了** `ja` 的特征，所以报错没变。

### 处置（提交 `652c6c2`）—— 已实测有效

只保留 **英文基础 + `zh-CN`** 一种本地化变体，前 1000 字符的假名清零。
这样 ② 的跳过逻辑无论怎么走都不会踩到。

**验证结果**：改动推送后，Greasy Fork 返回「以下脚本已成功导入」。反向印证了上述因果链。

**代价**：繁体中文与日文用户在 Greasy Fork 上看到英文标题与描述。
功能完全不受影响（这些字段只影响展示）。

### 如果以后想加回多语言

必须避免「检测出的默认语言」与「提供了 `@name:xx` 的语言」错配。稳妥做法：

- 每种 `@name:xx` 都配一个**内容不同**的 `@description:xx`（相同也报错）
- 或干脆不写任何 `@name:xx`，只用基础 `@name`
- 改完先确认脚本前 1000 字符里没有会误导语言检测的文字

> 仍未确证的一点：`full_text` 的确切定义（在 `app/models/script_version_js.rb` 里，
> 排查时未取到）。若它不是「整个 code 含头部元数据」，上述因果链的中间环节会弱一些——
> 但结论已经实测通过，处置方式本身是可靠的。

---
