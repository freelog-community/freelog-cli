import { expect, it } from 'vitest';
import { createProgram } from '../../src/bin/program';
import { importStorageMetadata } from '../../src/domain/resource/version/storageMetadata';

it('主 CLI 移除依赖、支付和旧展品资源授权入口，保留授权包创建及运营命令', () => {
  const program = createProgram();
  const group = (name: string) => program.commands.find((command) => command.name() === name)!;
  expect(program.commands.map((command) => command.name())).not.toContain('payment');
  expect(group('version').commands.map((command) => command.name())).not.toContain('dep');
  expect(group('collection').commands.map((command) => command.name())).not.toContain('dep');
  const exhibit = group('exhibit').commands.map((command) => command.name());
  expect(exhibit).not.toContain('authorization');
  expect(exhibit).toEqual(expect.arrayContaining(['add', 'show', 'online', 'version']));
});

it('存储元数据不再接受依赖导入，在读取账号或工作稿前拒绝', async () => {
  await expect(
    importStorageMetadata({ cwd: 'unused', objectId: 'unused', groups: 'dependencies' }),
  ).rejects.toMatchObject({ code: 'STORAGE_METADATA_GROUPS' });
});
