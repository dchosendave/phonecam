import path from 'node:path';
import * as esbuild from 'esbuild';

const common: esbuild.BuildOptions = {
  absWorkingDir: path.resolve(import.meta.dirname, '..'),
  outdir: 'out',
  bundle: true,
  logLevel: 'warning',
};

/** The phone and OBS pages. */
export const clientBuild: esbuild.BuildOptions = {
  ...common,
  entryPoints: ['src/client/camera.ts', 'src/client/view.ts'],
  format: 'esm',
  target: ['safari16', 'chrome103'],
};

/** The desktop app: its main process with the server inside, and its window. */
const desktopBuilds: esbuild.BuildOptions[] = [
  {
    ...common,
    entryPoints: { main: 'src/desktop/main.ts', preload: 'src/desktop/preload.ts' },
    outdir: 'out/desktop',
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: ['electron', 'bufferutil', 'utf-8-validate'],
    define: { 'import.meta.dirname': '__dirname' },
  },
  {
    ...common,
    entryPoints: { window: 'src/desktop/window.ts' },
    outdir: 'out/desktop',
    format: 'esm',
    target: 'chrome130',
  },
];

if (import.meta.main) {
  await Promise.all([clientBuild, ...desktopBuilds].map((options) => esbuild.build({ ...options, minify: true })));
}
