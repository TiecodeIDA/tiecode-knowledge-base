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
3. 工程依赖版本不一致或索引缺少定义时，查工程实际依赖；布局、控件 ID 和事件绑定参考本工程已有 .tly / .t 文件。使用工程自身的 Android 工具链进行验证；本地 Linux tiec 的 C++ 生成结果不能验证 Android 工程。`;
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
