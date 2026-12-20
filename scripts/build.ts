import path from 'node:path';
import * as esbuild from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');

export const clientBuild: esbuild.BuildOptions = {
  absWorkingDir: root,
  entryPoints: ['src/client/camera.ts', 'src/client/view.ts'],
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: ['safari16', 'chrome103'],
  logLevel: 'warning',
};

if (import.meta.main) await esbuild.build({ ...clientBuild, minify: true });
