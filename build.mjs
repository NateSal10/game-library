// Puts the site together in dist/. The pages are used as they are; only the phone connection has to be bundled.
import { cp, mkdir, rm } from 'node:fs/promises';
import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
await mkdir('dist');
for (const f of ['index.html', 'join.html', 'style.css', 'join.css', 'library.js', 'room.js', 'join.js', 'games.json', 'icon.svg', 'art', 'fonts']) await cp(f, `dist/${f}`, { recursive: true });
await build({
  stdin: { contents: "export * from './phone-link/client/index.ts'; export { encode } from 'uqr';", resolveDir: '.' },
  bundle: true, minify: true, format: 'esm', target: ['es2022', 'safari16'], outfile: 'dist/connect.js', logLevel: 'warning',
});
