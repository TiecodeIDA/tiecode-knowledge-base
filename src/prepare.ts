import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { documentSchema, parseBundle } from './store.ts';

const manifestDocument = documentSchema.omit({ text: true }).partial({ source: true }).extend({
  file: z.string().min(1).max(1000),
  lineEnd: z.number().int().positive().max(10_000_000).optional(),
});
const manifestSchema = z.object({
  sequence: z.number().int().nonnegative(), version: z.string().min(1).max(80),
  skillFile: z.string().min(1).max(1000), documents: z.array(manifestDocument).min(1).max(20000),
});

async function readRelative(root: string, file: string) {
  if (isAbsolute(file)) throw new Error(`语料文件必须使用清单目录内的相对路径：${file}`);
  const real = await realpath(join(root, file));
  const path = relative(root, real);
  if (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) throw new Error(`语料文件超出清单目录：${file}`);
  return readFile(real, 'utf8');
}

export async function prepareBundle(manifestPath: string) {
  const path = await realpath(manifestPath);
  const root = dirname(path);
  const manifest = manifestSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  const skill = await readRelative(root, manifest.skillFile);
  const documents = [];
  for (const { file, lineStart, lineEnd, ...doc } of manifest.documents) {
    const source = await readRelative(root, file);
    const first = lineStart ?? 1;
    const lines = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    if (first > lines.length || (lineEnd !== undefined && (lineEnd < first || lineEnd > lines.length))) {
      throw new Error(`语料行范围无效：${file}（${first}–${lineEnd ?? lines.length}）`);
    }
    documents.push({ ...doc, path: doc.path ?? file, source: doc.source ?? file,
      text: lines.slice(first - 1, lineEnd).join(''), lineStart: first });
  }
  const bytes = Buffer.from(JSON.stringify({ schema: 1, sequence: manifest.sequence, version: manifest.version, skill, documents }, null, 2));
  parseBundle(bytes);
  return bytes;
}
