# 结绳知识库工作台

用桌面工作台管理本地结绳（TieCode）知识库，通过 MCP 和 Skill 给 OpenCode、Codex、Claude Code 提供同一份资料。当前版本包含可运行框架与演示语料，没有正式语法数据或微调模型。

## 启动

需要 Node.js `22.18+` 和 Rust。Linux 桌面构建还需要 Tauri 2 的系统依赖，包括 GTK 3 和 WebKitGTK 4.1 的开发包。

```sh
npm ci
npm run ui
```

桌面界面有四页：搜索和阅读原文、查看当前 Skill、配置公开发布源并更新或回退、查看客户端接入方式。首次启动用 `data/demo.json` 建立本地索引；可搜索 `数据库`、`SQL` 或 `GIS`。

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
| OpenCode V2 | 将插件的绝对路径加入现有 `opencode.json(c)` 的 `plugins` 数组，例如 `"/absolute/path/to/dist/plugins/opencode"`。服务端插件注册 MCP 和 Skill；TUI 提供 `/tiecode-status` 和 `/tiecode-update`。 |
| Codex | 从项目根目录运行 `codex plugin marketplace add "$PWD"`，再运行 `codex plugin add tiecode@tiecode-workbench`。 |
| Claude Code | 从项目根目录运行 `claude --plugin-dir "$PWD/dist/plugins/claude"`。 |

Skill 的入口文件随插件分发。每次处理结绳任务时，它让模型调用 `tiecode_skill` 获取当前快照中的工作流。知识库和工作流一起切换版本，不修改安装目录中的 `SKILL.md`，也不需要重新安装插件。若修改工具名、权限或 Skill 的发现规则，应发布新版插件。

## 发布公开更新

1. 维护者用下文的 `prepare` 命令从仓库文件构建语料，或以 `data/demo.json` 为模板手写一份 UTF-8 JSON。`schema` 固定为 `1`，正式发布的 `sequence` 从 `1` 开始递增；填写版本、工作流和有明确再分发许可的资料。单个发布附件上限为 32 MiB。
2. 核对内容后，用维护者的 Ed25519 私钥签名。私钥不进入本仓库、插件或 Release 附件；公钥应从可信的发布渠道提供给用户。

   ```sh
   tiecode-kb sign corpus.json /secure/path/release-private.pem tiecode-release.json
   ```

3. 在 GitHub Releases 中把 `tiecode-release.json` 上传为公开附件。用户在工作台填写静态下载地址和公钥，保存后点击「下载并更新」。也可以从命令行配置：

   ```sh
   tiecode-kb configure 'https://github.com/OWNER/REPO/releases/latest/download/tiecode-release.json' release-public.pem
   tiecode-kb update
   tiecode-kb rollback
   ```

当前没有预设公开地址或发布公钥。可先用 `tiecode-kb update /absolute/path/to/tiecode-release.json` 验证本地签名包。安装时先校验签名并试读新索引，再切换当前快照；更新前得到的原文引用仍可读取。查询使用本地 SDK 和 MCP `stdio`；更新只请求静态 HTTPS 附件。

## 导入语料与启用 RAG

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
tiecode-kb prepare corpus/manifest.json corpus.json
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
- **C++**：预留给结绳编译器的原生集成；当前由 Skill 使用工程已有的 `tiec` 工作流，尚未提供独立编译 MCP 工具。
- **公开发布**：桌面安装包、三端市场上架和首个 GitHub Release 尚未发布。

```sh
npm test
```

集成测试覆盖真实 MCP `stdio`、语料导入、Markdown 分段、平台和语言版本筛选、原文读取、LanceDB 混合检索、无效签名拒绝、Skill 更新与回退。测试中的静态下载响应和向量输入使用固定样例，不需要联网或下载模型。
