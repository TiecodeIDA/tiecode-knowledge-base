import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { currentSkill, readSource, search, status } from './store.ts';
import { compile, compilerStatus } from './compiler.ts';

export async function serve() {
  const server = new McpServer({ name: 'tiecode', version: '0.1.0' });
  const annotations = { readOnlyHint: true };
  async function report(callback: () => Promise<unknown>): Promise<CallToolResult> {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await callback(), null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] };
    }
  }

  server.registerTool('tiecode_status', { description: '查看本地结绳知识库是否为演示版及其版本。', annotations }, () => report(async () => {
    const { version, sequence, count } = await status();
    return { version, sequence, count };
  }));
  server.registerTool('tiecode_skill', { description: '读取随知识库远程更新的结绳开发工作流。每次开始结绳任务时调用。', annotations }, () => report(currentSkill));
  server.registerTool('tiecode_search', {
    description: '在当前结绳知识库中查询语法、符号、API 或示例。结合原文引用使用。',
    inputSchema: {
      query: z.string().min(1).max(200),
      platform: z.string().min(1).max(80).optional().describe('可选平台，如 android；仅匹配带对应标记的资料。'),
      languageVersion: z.string().min(1).max(80).optional().describe('可选结绳语言版本；不是知识库发布版本。'),
    }, annotations,
  }, ({ query, ...filters }) => report(() => search(query, filters)));
  server.registerTool('tiecode_read_source', {
    description: '读取检索结果的原文和出处。', inputSchema: { reference: z.string().max(170) }, annotations,
  }, ({ reference }) => report(() => readSource(reference)));
  server.registerTool('tiecode_compiler_status', { description: '检查本地 tiec、基础库和当前支持的源码版本。', annotations }, () => report(compilerStatus));
  server.registerTool('tiecode_compile', {
    description: '使用本地 tiec 检查可信工作区内的 .t 源码；当前支持 Linux / 源码版本 47。仅生成并清理临时 C++ 文件，不运行程序。',
    inputSchema: { sources: z.array(z.string().min(1).max(500)).min(1).max(16) },
  }, ({ sources }) => report(() => compile(sources, process.env.TIECODE_WORKSPACE)));

  await server.connect(new StdioServerTransport());
}
