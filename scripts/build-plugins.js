import { copyFile, cp, mkdir } from 'node:fs/promises';

await Promise.all(['opencode', 'codex', 'claude'].map(async (client) => {
  const destination = new URL(`../dist/plugins/${client}/`, import.meta.url);
  await cp(new URL(`../plugins/${client}/`, import.meta.url), destination, { recursive: true });
  const skills = new URL('skills/tiecode/', destination);
  await mkdir(skills, { recursive: true });
  await copyFile(new URL('../skills/tiecode/SKILL.md', import.meta.url), new URL('SKILL.md', skills));
}));
