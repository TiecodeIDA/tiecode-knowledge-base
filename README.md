# 结绳知识库工作台

用桌面工作台管理本地结绳（TieCode）知识库，通过 MCP 和 Skill 给 OpenCode、Codex、Claude Code 提供同一份资料。首次启动使用演示快照；可导入[安卓基本库原文](#导入-android-基本库)供桌面和 MCP 检索。

## 启动

需要 Node.js `22.18+` 和 Rust。Linux 桌面构建还需要 Tauri 2 的系统依赖，包括 GTK 3 和 WebKitGTK 4.1 的开发包。

```sh
npm ci
npm run ui
```

桌面界面有四页：搜索和阅读原文、查看当前 Skill、配置公开发布源并更新或回退、查看客户端接入方式。首次启动用 `data/demo.json` 建立本地索引；导入安卓基本库后可检索 `数据库.执行SQL查询语句`、`JSON对象` 或 `高级列表框`。

命令行可直接使用 `node bin/tiecode-kb.js`。如果要从其他目录或客户端调用，在项目根目录运行 `npm link`，确认各客户端启动环境能找到 `tiecode-kb`。如不希望全局链接，单独注册 MCP 时可把 `tiecode-kb` 替换成 `node /absolute/path/to/bin/tiecode-kb.js`。

```sh
tiecode-kb status
tiecode-kb search 数据库
tiecode-kb skill
```

默认数据在用户数据目录下的 `tiecode-workbench`。如设置 `TIECODE_DATA_DIR`，请给工作台与客户端设置同一个绝对路径。

## 构建和安装插件

```sh
npm run plugins:build
```

生成的三套插件位于 `dist/plugins/`，共享 `skills/tiecode/SKILL.md` 和 `tiecode-kb serve`。

| 客户端 | 本地接入 |
|---|---|
| OpenCode V2 | 将插件的绝对路径加入现有 `opencode.json(c)` 的 `plugins` 数组，例如 `"/absolute/path/to/dist/plugins/opencode"`。服务端插件注册 MCP 和 Skill；TUI 提供 `/tiecode-status` 和 `/tiecode-update`。桌面端启用插件后，通过标题栏「结绳」打开工具链页面。 |
| Codex | 从项目根目录运行 `codex plugin marketplace add "$PWD"`，再运行 `codex plugin add tiecode@tiecode-workbench`。 |
| Claude Code | 从项目根目录运行 `claude --plugin-dir "$PWD/dist/plugins/claude"`。 |

Skill 的入口文件随插件分发。每次处理结绳任务时，它让模型调用 `tiecode_skill` 获取当前快照中的工作流。知识库和工作流一起切换版本，不修改安装目录中的 `SKILL.md`，也不需要重新安装插件。若修改工具名、权限或 Skill 的发现规则，应发布新版插件。

### 本地编译器

首版使用 `TiecodeCompiler-Public` 的 `4.7.0-beta3`（提交 `688aebd0887457fd2b6ae7abefd415eafa430e04`）。从已有的工具链快照取 Linux x86_64 `tiec`、`CXX_基本类型.t` 和 `CXX_数据结构.t`，放入工作台数据目录下的 `toolchains/4.7.0-beta3-linux-x86_64/`，并给 `tiec` 添加执行权限。工具链不会随公开知识库下载。

```sh
tiecode-kb compiler-status
tiecode-kb compile relative/path/to/main.t
```

OpenCode 插件为 MCP 指定当前项目目录；其他客户端如要启用编译诊断，应在本地 MCP 配置中设置 `TIECODE_WORKSPACE` 为受信项目的绝对路径。`tiecode_compile` 只接收项目内的 `.t` 源文件，只做编译检查，不适用于 Android 打包或运行。

## 发布公开更新

1. 维护者用下文的 `prepare` 命令从仓库文件构建语料，或以 `data/demo.json` 为模板手写一份 UTF-8 JSON。`schema` 固定为 `1`，正式发布的 `sequence` 从 `1` 开始递增；填写版本、工作流和有明确再分发许可的资料。单个发布附件上限为 32 MiB。
2. 核对内容后，用维护者的 Ed25519 私钥签名。私钥不进入本仓库、插件或 Release 附件；公钥应从可信的发布渠道提供给用户。

   ```sh
   tiecode-kb sign data/generated/corpus.json /secure/path/release-private.pem data/generated/tiecode-release.json
   ```

3. 在 GitHub Releases 中把 `tiecode-release.json` 上传为公开附件。用户在工作台填写静态下载地址和公钥，保存后点击「下载并更新」。也可以从命令行配置：

   ```sh
   tiecode-kb configure 'https://github.com/OWNER/REPO/releases/latest/download/tiecode-release.json' release-public.pem
   tiecode-kb update
   tiecode-kb rollback
   ```

当前没有预设公开地址或发布公钥。可先用 `tiecode-kb update /absolute/path/to/tiecode-release.json` 验证本地签名包。安装时先校验签名并试读新索引，再切换当前快照；更新前得到的原文引用仍可读取。查询使用本地 SDK 和 MCP `stdio`；更新只请求静态 HTTPS 附件。

## 导入语料与启用 RAG

### 导入 Android 基本库

语料来自 [Tiecode-AndroidLib 的固定提交 `08ba37c`](https://gitee.com/mobile-ipe/Tiecode-AndroidLib/commit/08ba37cebf9ec99c3722534f6924d09f3eece26f)，`lib.json` 声明库版本 `4.7.0-beta2`。上游未声明结绳源码版本；查询时用 `--platform android`，不要用库版本填 `--language-version`。

| 上游目录 | `.t` 文件数 | 内容 |
| --- | ---: | --- |
| `AndroidX/` | 9 | 兼容窗口、布局管理器和高级列表框 |
| `Java/` | 14 | JVM 基本类型、集合、多线程、文件 I/O、压缩和网络封装 |
| `UI样式/`、`图像/` | 3 | 文本与组件样式、图像类 |
| `工具类/` | 18 | 文件、网络、颜色、类型转换、调试等工具 |
| `数据存储/` | 6 | SQLite 数据库与记录集、私有目录、JSON、Properties 等 |
| `环境/`、`配置/` | 12 | 应用、窗口、服务、系统组件、设备信息和清单常量 |
| `组件/` | 17 | 按钮、文本和列表组件、对话框、布局与事件 |

导入器读取固定提交中的 79 个 `.t` 文件以及原始 `README.md`、`lib.json` 和 `LICENSE`（GPL-3.0）。索引按类组织源码，成员较多的类分为连续片段，可搜类、命名成员或 `类名.成员名`。结果保留仓库链接、修订、路径和片段起始行；原文不重写。`extra_java/` 和 `extra_xml/` 是辅助实现与资源，`依赖库/` 是 AAR/JAR；可通过上游仓库查看，不加入 API 索引。

两个仓库并列放置。安卓库固定在 `../tiecode-compiler/vendor/Tiecode-AndroidLib/` 子模块中，版本和相对路径记录在 [`data/sources/androidlib.json`](data/sources/androidlib.json)。在知识库仓库根目录执行：

```sh
git -C ../tiecode-compiler submodule update --init -- vendor/Tiecode-AndroidLib
npm run corpus:android
node bin/tiecode-kb.js import-local data/generated/androidlib.json
node bin/tiecode-kb.js search --platform android -- '数据库.执行SQL查询语句'
```

`data/generated/` 保存可重建的语料包，不提交到 Git。`import-local` 用于经过核对的本机语料，不读取或修改远程发布配置。序号见[来源清单](data/sources/androidlib.json)，快照版本的 `-rN` 后缀对应序号。本次工作流更新可覆盖序号 `1` 的快照，库版本和原文修订不变。重复导入同一份包不会重复安装，替换当前快照的包需使用更高序号。桌面、CLI 和 MCP 从同一个持久数据目录读取 LanceDB 索引，实际路径可用 `tiecode-kb status` 查看；使用 `tiecode-kb skill` 可查看当前快照的工作流。实际 Android 构建需使用项目自己的工具链。目录与更新约定见 [AGENTS.md](AGENTS.md)。

### 导入其他资料

维护者把清单放在语料目录中，文件路径相对于清单。例子中的版本、修订和行范围需要替换成真实来源：

```json
{
  "sequence": 1,
  "version": "0.1.0",
  "skillFile": "workflow.md",
  "documents": [
    {
      "id": "sql-guide",
      "title": "数据库操作手册",
      "file": "docs/sql.md",
      "revision": "对应 Git 提交",
      "platform": "android",
      "languageVersion": "47"
    },
    {
      "id": "database-example",
      "title": "查询示例",
      "file": "examples/database.t",
      "revision": "对应 Git 提交",
      "symbols": ["真实的结绳方法名"],
      "lineStart": 1,
      "lineEnd": 20
    }
  ]
}
```

```sh
mkdir -p data/generated
tiecode-kb prepare corpus/manifest.json data/generated/corpus.json
tiecode-kb search --platform android --language-version 47 -- 数据库
```

Mastra 按 Markdown 标题组织文档，对长章节和普通文本做有重叠的切分。`.t`、`.tly` 以完整文件或维护者指定的行范围入库；`lineStart`、`lineEnd` 是从 1 开始的闭区间。`tiecode_read_source` 返回清单指定的原始内容。平台和语言版本是可选的严格过滤条件，未标记的资料只会参与未指定相应条件的查询。旧快照可以用 `tiecode-kb reindex` 补建 RAG 索引，快照和出处 ID 保持不变。

**启用可选的本地混合检索：**准备 [multilingual-e5-small 的 ONNX 版本](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78)，目录内需有 `config.json`、`tokenizer.json`、`tokenizer_config.json` 和 `onnx/model_quantized.onnx`。模型不随项目分发。请把指定修订放在独立目录；更换模型文件时用新目录重建索引，避免复用旧向量。

```sh
export TIECODE_EMBEDDING_DIR=/absolute/path/to/multilingual-e5-small
tiecode-kb reindex
tiecode-kb search '怎样保存和读取应用资料'
```

桌面工作台和三个客户端需要从能继承该环境变量的环境启动。配置后，新快照安装时也会尝试构建向量索引；如果模型无法加载，全文索引仍可安装和查询。嵌入在本地 CPU 推理，运行时禁止下载模型。LanceDB 原生合并全文与向量结果，精确符号命中优先；模型无需微调即可试运行。

## 技术栈和当前边界

- **Rust / Tauri 2**：桌面窗口，通过 Tauri IPC 调用固定的本地命令。
- **TypeScript / Node.js**：工作台界面、更新器、检索入口、MCP 和 OpenCode 插件。Mastra RAG 负责文档切分，LanceDB 官方 Node SDK 直接调用 Rust 检索引擎。本地嵌入可选。
- **编译器**：`tiecode_compile` 通过本地 `tiec` 检查 Linux x86_64 / 源码版本 `47`。生成的 C++ 仅用于验证，不执行，也不保留编译输出。
- **发布范围**：GitHub Release 提供源码版本；桌面安装包、插件市场分发和签名语料更新源尚未提供。

```sh
npm test
```

集成测试覆盖真实 MCP `stdio`、语料导入、Markdown 分段、平台和语言版本筛选、原文读取、LanceDB 混合检索、无效签名拒绝、Skill 更新与回退。测试中的静态下载响应和向量输入使用固定样例，不需要联网或下载模型。
