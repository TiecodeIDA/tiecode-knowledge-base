import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { dataDirectory } from './store.ts';

const execute = promisify(execFile);
const release = '4.7.0-beta3';
const revision = '688aebd0887457fd2b6ae7abefd415eafa430e04';
const core = {
  'tiec': '328c912dc055884e9b05281f1d7997751fdc23612a7a3fb41079c0c9dfdfb186',
  'CXX_基本类型.t': 'a66d0cc6052dfb431033c0f8eb105799f160c6706ef399e6135153ce8a7657ef',
  'CXX_数据结构.t': '259064896192ec880836faddcc840d2891eb2a8d91e5d71b6beb8db638f77e75',
};
export const compilerDirectory = join(dataDirectory, 'toolchains', `${release}-linux-x86_64`);

async function verifyCompiler() {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('此版本仅接入 Linux x86_64 工具链。');
  await access(join(compilerDirectory, 'tiec'), constants.X_OK);
  for (const [file, digest] of Object.entries(core)) {
    const bytes = await readFile(join(compilerDirectory, file));
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error(`工具链文件校验失败：${file}`);
  }
}

export async function compilerStatus() {
  const identity = { release, revision, platform: 'linux', languageVersion: '47', directory: compilerDirectory };
  try {
    await verifyCompiler();
    return { ...identity, ready: true };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { ...identity, ready: false, detail: code === 'ENOENT' || code === 'EACCES'
      ? '未安装完整的 tiec 与 CXX 基础库，或 tiec 不可执行。'
      : error instanceof Error ? error.message : String(error) };
  }
}

export async function compile(sources: string[], workspace?: string) {
  const toolchain = await compilerStatus();
  if (!toolchain.ready) return { status: 'toolchain_unavailable', toolchain };
  if (!workspace || !isAbsolute(workspace)) throw new Error('编译需要由客户端配置项目根目录 TIECODE_WORKSPACE。');
  if (sources.length < 1 || sources.length > 16) throw new Error('请选择 1–16 个项目内的 .t 文件。');
  const root = await realpath(workspace);
  const files = new Map<string, string>();
  for (const source of sources) {
    if (isAbsolute(source) || !/\.t$/i.test(source)) throw new Error(`仅支持项目内相对路径的 .t 文件：${source}`);
    const file = await realpath(join(root, source));
    const path = relative(root, file);
    const info = await stat(file);
    if (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) || !info.isFile() || info.size > 1024 * 1024) {
      throw new Error(`编译输入必须是项目内不超过 1 MiB 的普通文件：${source}`);
    }
    files.set(path, file);
  }
  const staging = await mkdtemp(join(tmpdir(), 'tiecode-compile-'));
  try {
    const input: string[] = [];
    const names = new Map<string, string>();
    for (const [path, file] of files) {
      const name = `${input.length}-${basename(file)}`;
      const copy = join(staging, name);
      await copyFile(file, copy);
      input.push(copy);
      names.set(name, path);
    }
    const libraries = Object.keys(core).filter((name) => name.endsWith('.t')).map((name) => join(compilerDirectory, name));
    const args = ['--platform', toolchain.platform, '--source', toolchain.languageVersion, '-o', join(staging, 'out'), ...input, ...libraries];
    const options = { cwd: staging, timeout: 15000, killSignal: 'SIGKILL' as const, maxBuffer: 512 * 1024, env: { LANG: 'C.UTF-8' } };
    let exitCode: number | null = 0;
    let failure = '';
    let log;
    try {
      const { stdout, stderr } = await execute(join(compilerDirectory, 'tiec'), args, options);
      log = `${stdout}\n${stderr}`;
    } catch (error) {
      const result = error as { code?: number | string; killed?: boolean; stdout?: string; stderr?: string; message?: string };
      exitCode = typeof result.code === 'number' ? result.code : null;
      failure = result.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output_limit' : result.killed ? 'timeout' : exitCode === null ? 'compiler_error' : '';
      log = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim() || result.message || '无法运行编译器。';
    }
    const diagnostics = log.split('\n').flatMap((line) => {
      const match = /^\[(ERROR|WARN(?:ING)?)\]\s+(.+?):(?:错误|警告)\((\d+),(\d+)\):\s*(.*)$/u.exec(line);
      if (!match) return [];
      const [, level, file, row, column, message] = match;
      return [{ severity: level === 'ERROR' ? 'error' : 'warning', file: names.get(basename(file)) ?? basename(file),
        line: Number(row), column: Number(column), message }];
    }).slice(0, 100);
    for (const [name, path] of names) log = log.replaceAll(join(staging, name), path);
    return { status: failure || (exitCode === 0 ? 'compiled' : /缺少编译器必要类型定义/.test(log) ? 'dependency_missing' : 'compile_failed'),
      exitCode, toolchain, diagnostics, log: log.replaceAll(staging, '<临时编译目录>').trim().slice(0, 12000) };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
