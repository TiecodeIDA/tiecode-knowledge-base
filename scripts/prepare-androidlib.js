import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBundle } from '../src/store.ts';

const namedDeclaration = /^(类|方法|属性读|属性写|属性|定义事件|事件|常量)[\t ]+([\p{ID_Start}_$][\p{ID_Continue}$]*)/u;

function declarations(lines) {
  const classes = [];
  let current;
  let embedded = false;
  let comment = false;
  let triviaStart = 0;

  for (const [line, raw] of lines.entries()) {
    const text = raw.trim();
    if (embedded) {
      if (/^@end\b/.test(text)) {
        embedded = false;
        triviaStart = line + 1;
      }
      continue;
    }
    if (comment) {
      if (text.includes('*/')) comment = false;
      continue;
    }
    if (text.startsWith('/*')) {
      comment = !text.includes('*/', 2);
      continue;
    }
    if (/^@code\b/.test(text)) {
      embedded = true;
      continue;
    }
    if (!text || text.startsWith('//') || text.startsWith('@')) continue;

    const match = namedDeclaration.exec(text);
    if (match?.[1] === '类' && raw.trimStart() === raw) {
      current = { name: match[2], start: triviaStart, members: [] };
      classes.push(current);
    } else if (/^结束\s+类(?:\s|$)/u.test(text)) {
      current = undefined;
    } else if (match && current && match[1] !== '类') {
      current.members.push({ name: match[2], start: triviaStart });
    }
    triviaStart = line + 1;
  }
  if (classes.length) classes[0].start = 0;
  return classes;
}

function sourceDocuments(path, text, fileIndex, provenance) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const packageName = /^\uFEFF?包名[\t ]+(\S+)/mu.exec(text)?.[1];
  const classes = declarations(lines);
  const documents = [];
  const add = (name, start, end, symbols) => {
    documents.push({ ...provenance,
      id: `androidlib-${fileIndex}-${start + 1}`,
      title: `${basename(path, '.t')}：${name}`,
      text: lines.slice(start, end).join(''), lineStart: start + 1, symbols: [...symbols],
    });
  };

  for (const [index, type] of classes.entries()) {
    let start = type.start;
    const end = classes[index + 1]?.start ?? lines.length;
    let symbols = new Set([type.name]);
    if (packageName) symbols.add(`${packageName}.${type.name}`);
    for (const member of type.members) {
      const names = [member.name, `${type.name}.${member.name}`];
      if (new Set([...symbols, ...names]).size > 30) {
        add(type.name, start, member.start, symbols);
        start = member.start;
        symbols = new Set();
      }
      for (const name of names) symbols.add(name);
    }
    add(type.name, start, end, symbols);
  }
  if (classes.length === 0) add('源文件', 0, lines.length, []);
  return documents;
}

const manifest = new URL('../data/sources/androidlib.json', import.meta.url);
const { checkout: checkoutPath, repository, revision, platform, sequence } = JSON.parse(await readFile(manifest, 'utf8'));
const checkout = fileURLToPath(new URL(checkoutPath, manifest));
const output = fileURLToPath(new URL('../data/generated/androidlib.json', import.meta.url));
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' });
if (git('rev-parse', '--show-prefix').trim() || git('rev-parse', 'HEAD').trim() !== revision) {
  throw new Error('安卓库子模块未初始化，或提交与来源清单不一致。请在 tiecode-compiler 中检查 git submodule status。');
}
const files = git('ls-tree', '-r', '-z', '--name-only', revision, '--', '源代码')
  .split('\0').filter((path) => path.endsWith('.t'));
if (files.length === 0) throw new Error('固定修订中没有找到安卓基本库 .t 文件。');

const library = JSON.parse(git('show', `${revision}:lib.json`));
const source = (path) => `${repository}/blob/${revision}/${path.split('/').map(encodeURIComponent).join('/')}`;
const provenance = (path) => ({ source: source(path), path, revision, platform });
const documents = files.flatMap((path, index) =>
  sourceDocuments(path, git('show', `${revision}:${path}`), index, { ...provenance(path), format: 'tiecode' }));
const metadataFiles = [
  { path: 'README.md', title: '安卓基本库：上游 README', format: 'markdown' },
  { path: 'lib.json', title: '安卓基本库：库版本与项目元数据', format: 'text' },
  { path: 'LICENSE', title: '安卓基本库：上游许可证（GPL-3.0）', format: 'text' },
];
for (const [index, { path, title, format }] of metadataFiles.entries()) {
  documents.push({ ...provenance(path), id: `androidlib-meta-${index}`, title, format, lineStart: 1,
    text: git('show', `${revision}:${path}`) });
}

const skill = `## 结绳 Android 基本库工作流

本快照收录 Tiecode-AndroidLib ${library.version}（提交 ${revision}）的 .t 源码及上游元数据。库版本不等于结绳源码版本；上游未声明源码版本。本快照不包含 .tly 布局定义。

1. 从项目配置和依赖确认实际使用的 Android 库版本。调用 tiecode_search 时设 platform=android，省略 languageVersion；即使项目源码版本已知，传入它也会过滤掉此库。优先搜索「类名.成员名」，再分别搜索类名或成员名。
2. 用命中的 reference 调用 tiecode_read_source。核对包名、类和成员声明、参数、返回值、注解及权限要求；引用时使用原文路径、行号和固定提交。结果摘要可能截断，相关命中也不代表存在所查 API。
3. Android 界面优先复用已经核对的结绳组件和基本库 API。按功能读原文、在同一任务中复用：文字样式查「文本框」（「按钮」继承它）；子组件边距查父布局的「可调整边距布局组件.上外边距」等方法；圆角和涟漪查「组件样式操作」。核对被调用的类、像素单位、透明色遮罩及系统版本行为。有功能缺口或行为不等价时，再保留最小的 Java 封装并说明原因。
4. 工程依赖版本不一致或索引缺少定义时，查工程实际依赖；布局、控件 ID 和事件绑定参考本工程已有 .tly / .t 文件。使用工程自身的 Android 工具链进行验证；本地 Linux tiec 的 C++ 生成结果不能验证 Android 工程。
5. 修改 Android 界面后，如果 MCP 提供 tiecode_preview_refresh，保存后请求刷新一次；多工程工作区传含 app.json 的相对工程目录 project。该工具由客户端插件及其 MCP 提供。刷新不构建、安装或启动 APK，设备画面仅反映当前前台应用。
6. 新建或接手工程时先确认入口、包名、依赖及构建实际编译的 .t 文件。多功能应用按职责组织源码：窗口管理界面和事件，业务规则、持久化、可复用组件和平台适配按需独立；小型演示可用单文件。接手已有工程优先沿用现有结构；需要拆分时逐项提取，维持行为及数据兼容，并验证新增文件已纳入正常构建及变更跟踪。

### 用户操作与轻量验证

- 默认不接管用户正在使用的桌面、浏览器或手机。只有用户明确要求操作相应界面时，才在其指定范围内点击、输入、切换前台应用或确认弹窗；普通开发、测试或预览请求不等于授权接管。可用工作区文件、命令行构建、日志、状态或隔离测试完成的工作，优先用这些方式。提交布局预览刷新请求可以保持只读刷新体验，不代替用户安装、启动或操作应用。
- 默认不截图。需要确认视觉问题且没有更轻的验证方式时，优先对目标窗口或区域取一张图，使用足以看清问题的分辨率。只在界面状态有实质变化且确有对比需要时再补图。避免连续抓屏、重复上传和将中间截图逐张加入会话；用简短文字记录验证结果，减少会话上下文和等待时间。`;
const bundle = { schema: 1, sequence, version: `androidlib-${library.version}-${revision.slice(0, 7)}-r${sequence}`, skill, documents };
const bytes = Buffer.from(JSON.stringify(bundle));
parseBundle(bytes);
await mkdir(dirname(output), { recursive: true });
const pending = `${output}.${randomUUID()}`;
try {
  await writeFile(pending, bytes, { flag: 'wx' });
  await rename(pending, output);
} finally {
  await rm(pending, { force: true });
}
console.log(JSON.stringify({ output, revision, libraryVersion: library.version, files: files.length, documents: documents.length }, null, 2));
