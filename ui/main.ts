export {};

type Request =
  | { action: 'status' | 'skill' | 'configuration' | 'update' | 'rollback' }
  | { action: 'search'; query: string; platform?: string; languageVersion?: string }
  | { action: 'read'; reference: string }
  | { action: 'configure'; url: string; key: string };
type Desktop = { core: { invoke<T>(command: string, args: { request: Request }): Promise<T> } };
type Status = { version: string; count: number; sequence: number; previous: string | null; directory: string };
type Origin = { source: string; version: string; platform?: string; languageVersion?: string; path?: string; revision?: string; lineStart?: number };
type Hit = Origin & { reference: string; title: string; excerpt: string; section?: string };
type Source = Origin & { title: string; text: string };
type Configuration = { url: string; key: string };

const desktop = (window as Window & { __TAURI__?: Desktop }).__TAURI__;
function run<T>(request: Request): Promise<T> {
  if (!desktop) return Promise.reject(new Error('请从结绳工作台启动界面。'));
  return desktop.core.invoke<T>('run', { request });
}

function element<T extends HTMLElement = HTMLElement>(id: string): T {
  const item = document.getElementById(id);
  if (!item) throw new Error(`界面缺少 ${id}`);
  return item as T;
}

function notify(text: string, error = false) {
  const notice = element('notice');
  notice.textContent = text;
  notice.classList.toggle('error', error);
  notice.hidden = text.length === 0;
}

function formatOrigin(origin: Origin) {
  const location = origin.path && `${origin.path}${origin.lineStart ? `:${origin.lineStart}` : ''}`;
  return [origin.source, location === origin.source ? '' : location, origin.revision, origin.platform,
    origin.languageVersion && `结绳 ${origin.languageVersion}`, origin.version].filter(Boolean).join(' · ');
}

async function perform(action: () => Promise<void>) {
  try {
    await action();
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), true);
  }
}

const rollback = element<HTMLButtonElement>('rollback');
const update = element<HTMLButtonElement>('update');
let hasPrevious = false;
async function refresh() {
  // Read status first so a fresh install only seeds one time.
  const info = await run<Status>({ action: 'status' });
  const skill = await run<{ version: string; skill: string }>({ action: 'skill' });
  const label = info.sequence === 0 ? `${info.version} · 内置演示` : info.version;
  element('sidebar-version').textContent = label;
  element('update-version').textContent = label;
  element('update-detail').textContent = `${info.count} 条资料 · ${info.directory}`;
  element('skill-version').textContent = skill.version;
  element('skill-body').textContent = skill.skill;
  hasPrevious = Boolean(info.previous);
  rollback.disabled = !hasPrevious;
}

for (const button of document.querySelectorAll<HTMLButtonElement>('nav [data-page]')) {
  button.addEventListener('click', () => {
    document.querySelector('nav [aria-current]')?.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'page');
    document.querySelectorAll<HTMLElement>('.page').forEach((page) => { page.hidden = page.id !== button.dataset.page; });
  });
}

element<HTMLFormElement>('search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const query = element<HTMLInputElement>('query').value.trim();
  if (!query) return;
  const submit = element('search-form').querySelector('button')!;
  const results = element('results');
  submit.disabled = true;
  element('source').hidden = true;
  results.textContent = '正在查询…';
  void perform(async () => {
    try {
      const platform = element<HTMLInputElement>('platform').value.trim() || undefined;
      const languageVersion = element<HTMLInputElement>('language-version').value.trim() || undefined;
      const hits = await run<Hit[]>({ action: 'search', query, platform, languageVersion });
      results.textContent = hits.length ? '' : '未找到匹配。可以尝试函数名或更短的关键词。';
      for (const hit of hits) {
        const button = document.createElement('button');
        button.className = 'result';
        const title = document.createElement('strong');
        title.textContent = hit.title;
        const origin = document.createElement('span');
        origin.textContent = [formatOrigin(hit), hit.section].filter(Boolean).join(' · ');
        button.append(title, origin, document.createTextNode(hit.excerpt));
        button.addEventListener('click', () => void perform(async () => {
          const source = await run<Source>({ action: 'read', reference: hit.reference });
          element('source-title').textContent = source.title;
          element('source-origin').textContent = formatOrigin(source);
          element('source-body').textContent = source.text;
          element('source').hidden = false;
          element('source').scrollIntoView({ block: 'nearest' });
        }));
        results.append(button);
      }
    } catch (error) {
      results.textContent = '';
      throw error;
    } finally {
      submit.disabled = false;
    }
  });
});

const url = element<HTMLInputElement>('release-url');
const key = element<HTMLTextAreaElement>('release-key');
element('update-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void perform(async () => {
    await run({ action: 'configure', url: url.value, key: key.value });
    notify('更新源已保存。');
  });
});

function changeVersion(action: 'update' | 'rollback') {
  update.disabled = rollback.disabled = true;
  notify(action === 'update' ? '正在下载、验证和构建本地索引…' : '正在切换版本…');
  void perform(async () => {
    try {
      await run({ action });
      await refresh();
      element('results').replaceChildren();
      element('source').hidden = true;
      notify(action === 'update' ? '知识库与 Skill 已同步。' : '知识库与 Skill 已切换到上一版。');
    } finally {
      update.disabled = false;
      rollback.disabled = !hasPrevious;
    }
  });
}

update.addEventListener('click', () => changeVersion('update'));
rollback.addEventListener('click', () => changeVersion('rollback'));
void perform(async () => {
  await refresh();
  const config = await run<Configuration>({ action: 'configuration' });
  url.value = config.url;
  key.value = config.key;
});
