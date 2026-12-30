#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { currentSkill, installUpdate, readSource, reindex, rollback, search, status } from '../src/store.ts';
import { configureUpdate, signRelease, updateConfiguration, updateFromRelease } from '../src/update.ts';

const [command, ...args] = process.argv.slice(2);

async function main() {
  switch (command) {
    case 'serve': return (await import('../src/mcp.ts')).serve();
    case 'status': return status();
    case 'search': {
      const { values, positionals } = parseArgs({ args, allowPositionals: true,
        options: { platform: { type: 'string' }, 'language-version': { type: 'string' } } });
      return search(positionals.join(' '), { platform: values.platform, languageVersion: values['language-version'] });
    }
    case 'read': return readSource(args[0]);
    case 'skill': return currentSkill();
    case 'rollback': return rollback();
    case 'reindex': return reindex();
    case 'compiler-status': return (await import('../src/compiler.ts')).compilerStatus();
    case 'compile': {
      const result = await (await import('../src/compiler.ts')).compile(args, process.env.TIECODE_WORKSPACE || process.cwd());
      if (result.status !== 'compiled') process.exitCode = 1;
      return result;
    }
    case 'prepare': {
      const [manifest, output] = args;
      if (!manifest || !output) throw new Error('用法：tiecode-kb prepare <语料清单> <输出JSON>');
      const { prepareBundle } = await import('../src/prepare.ts');
      await writeFile(output, await prepareBundle(manifest), { flag: 'wx' });
      return { output };
    }
    case 'import-local': {
      if (args.length !== 1) throw new Error('用法：tiecode-kb import-local <受信的本地语料JSON>');
      const bytes = await readFile(args[0]);
      await status();
      return installUpdate(bytes);
    }
    case 'configure': {
      const [url, publicKey] = args;
      if (publicKey === '-') {
        const chunks = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        return configureUpdate(url, Buffer.concat(chunks).toString('utf8'));
      }
      return configureUpdate(url, await readFile(publicKey, 'utf8'));
    }
    case 'configuration': return updateConfiguration();
    case 'update': return updateFromRelease(args[0]);
    case 'sign': {
      const [input, privateKey, output] = args;
      await writeFile(output, signRelease(await readFile(input), await readFile(privateKey)), { flag: 'wx' });
      return { output };
    }
    default:
      return 'tiecode-kb serve | status | search [--platform 平台] [--language-version 语言版本] <关键词> | read <引用> | skill | compiler-status | compile <项目内.t文件...> | reindex | prepare <语料清单> <输出JSON> | import-local <受信的本地语料JSON> | configure <HTTPS地址> <公钥文件> | update [本地签名包] | rollback | sign <语料JSON> <私钥文件> <输出文件>';
  }
}

try {
  const result = await main();
  if (result !== undefined) console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
