// Inlines the dataset into dashboard/template.html -> dashboard/index.html (opens by double-click, no server).
// Run: node scripts/build-dashboard.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const data = readFileSync(new URL('data/bookleaf_sample_data.json', root), 'utf8');
const json = JSON.stringify(JSON.parse(data)).replace(/</g, '\\u003c');
const html = readFileSync(new URL('dashboard/template.html', root), 'utf8').replace('/*DATA*/null', () => json);
writeFileSync(new URL('dashboard/index.html', root), html);
console.log('Built dashboard/index.html');
