import plugin from '@opencode/plugin';
import ui from '@opencode/ui';

type Toolchain = { release: string; revision: string; platform: string; languageVersion: string; ready: boolean; detail?: string };
type Knowledge = { version: string; count: number };

export default plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService('Layout');
  const Process = ctx.GetService('Process');
  const changed = ctx.CreateSignal();
  let toolchain: Toolchain | undefined;
  let knowledge: Knowledge | undefined;
  let busy = false;
  let error = '';

  async function refresh() {
    if (busy) return;
    busy = true;
    error = '';
    changed.Fire();
    const program = typeof ctx.options.runtime === 'string' ? ctx.options.runtime : 'tiecode-kb';
    try {
      const compiler = await Process.RunAsync({ program, args: ['compiler-status'], timeout: 8 });
      if (!compiler.ok) throw new Error(compiler.stderr || compiler.error || '无法启动结绳运行时。');
      toolchain = JSON.parse(compiler.stdout);
      const library = await Process.RunAsync({ program, args: ['status'], timeout: 12 });
      if (!library.ok) throw new Error(library.stderr || library.error || '无法读取知识库状态。');
      knowledge = JSON.parse(library.stdout);
    } catch (cause) {
      error = String(cause);
    } finally {
      busy = false;
      changed.Fire();
    }
  }

  function open() {
    Layout.OpenSettings('toolchain');
    task.spawn(refresh);
  }

  ctx.AddCommand({ id: 'toolchain', title: '结绳：打开工具链', slash: { name: 'tiecode' }, run: open });
  ctx.AddTitlebarItem({ id: 'toolchain', alwaysInTitlebar: true, show: () => ({ label: '结绳', icon: 'code' }), run: open });
  ctx.AddSettingsPage({
    id: 'toolchain', title: '结绳工具链', description: '查看编译器、知识库与 MCP 接入状态。',
    render: (view) => view.Memo('overview', String(changed.Version()), () => ui.col({ w: 'full', pad: 16, gap: 14 }, [
      ui.frame({ direction: 'col', gap: 10, pad: 16, fill: 'surface-1', radius: 8, w: 'full' }, [
        ui.row({ gap: 10, align: 'center' }, [
          ui.text('本地编译器', { weight: 'semibold', size: 16 }),
          ui.badge({ text: busy ? '正在检查' : toolchain?.ready ? '就绪' : toolchain ? '未就绪' : '待检查' }),
        ]),
        ui.text(toolchain ? `${toolchain.release} · ${toolchain.platform} · 源码版本 ${toolchain.languageVersion}` : '通过本地 tiec 将结绳源码转换为 C++。'),
        ui.text(toolchain?.detail ?? (toolchain ? `上游提交 ${toolchain.revision.slice(0, 12)}` : '首版支持 Linux x86_64。'), { color: 'text-weak' }),
      ]),
      ui.frame({ direction: 'col', gap: 10, pad: 16, fill: 'surface-1', radius: 8, w: 'full' }, [
        ui.text('知识库与 Skill', { weight: 'semibold', size: 16 }),
        ui.text(knowledge ? `${knowledge.version} · ${knowledge.count} 条资料` : '状态未读取'),
        ui.text('通过本地 MCP 查询，并使用当前版本的 Skill。', { color: 'text-weak' }),
      ]),
      ui.text(error, { color: 'status-danger' }),
      ui.row({ gap: 10 }, [ui.button({ text: '刷新状态', disabled: busy, onPress: view.Handler(refresh) })]),
    ])),
  });
});
