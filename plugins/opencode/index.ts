import { Plugin, Skill } from '@opencode/plugin';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export default Plugin.define({
  id: 'tiecode',
  async setup(ctx) {
    const path = fileURLToPath(new URL('./skills/tiecode/SKILL.md', import.meta.url));
    const content = (await readFile(path, 'utf8')).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
    const skill = await ctx.skill.transform((editor) => {
      const id = Skill.ID.make('tiecode');
      if (editor.get(id)) return;
      editor.add({
        id,
        name: Skill.Name.make('tiecode'),
        description: '编写和检查结绳（TieCode）源码与布局时查知识库并验证代码。',
        path: Skill.Info.fields.path.make(path),
        content,
      });
    });
    try {
      await ctx.mcp.transform((editor) => {
        if (!editor.get('tiecode')) editor.set('tiecode', { type: 'local', command: ['tiecode-kb', 'serve'] });
      });
    } catch (error) {
      skill.dispose();
      throw error;
    }
  },
});
