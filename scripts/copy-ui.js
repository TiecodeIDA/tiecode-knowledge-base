import { copyFile } from 'node:fs/promises';

await Promise.all(['index.html', 'styles.css'].map((file) =>
  copyFile(new URL(`../ui/${file}`, import.meta.url), new URL(`../dist/ui/${file}`, import.meta.url))));
