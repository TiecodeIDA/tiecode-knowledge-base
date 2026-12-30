import { Plugin } from '@opencode/plugin/tui';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);

export default Plugin.define({
  id: 'tiecode',
  setup(context) {
    context.keymap.layer(() => ({
      mode: 'global',
      commands: [
        { id: 'tiecode.status', title: '查看结绳知识库版本', palette: true, slash: { name: 'tiecode-status' }, run: () => run('status') },
        { id: 'tiecode.update', title: '更新结绳知识库和 Skill', palette: true, slash: { name: 'tiecode-update' }, run: () => run('update') },
      ],
    }));

    async function run(command: 'status' | 'update') {
      try {
        if (command === 'update') context.ui.toast.show({ message: '正在更新本地结绳知识库…' });
        const { stdout } = await execute('tiecode-kb', [command]);
        const { version, count } = JSON.parse(stdout);
        context.ui.toast.show({ message: `结绳知识库 ${version} · ${count} 条资料`, variant: 'success' });
      } catch (error) {
        const detail = error as { stderr?: string; message?: string };
        context.ui.toast.show({ message: detail.stderr?.trim() || detail.message || '无法访问本地结绳运行时。', variant: 'error' });
      }
    }
  },
});
