import { spawn } from 'node:child_process';
import * as esbuild from 'esbuild';
import { clientBuild } from './build.ts';

const ctx = await esbuild.context({ ...clientBuild, sourcemap: 'inline', logLevel: 'info' });
await ctx.watch();

const server = spawn(process.execPath, ['--watch', '--watch-preserve-output', 'src/server/main.ts'], {
  stdio: 'inherit',
  env: { ...process.env, PHONECAM_DEV: '1' },
});
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.kill();
    process.exit(0);
  });
}
