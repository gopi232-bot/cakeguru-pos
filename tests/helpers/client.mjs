// The staff client as one text: public/app.js, then the screen files it loads, in the order it loads them.
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL(`../../public/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
export const screenFiles = () => [...read('app.js').matchAll(/^import '\.\/(app\/[\w-]+\.js)';/gm)].map(m => m[1]);
export const clientCode = () => ['app.js', ...screenFiles()].map(read).join('\n');
