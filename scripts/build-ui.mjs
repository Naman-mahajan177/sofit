// Builds web/ once more for the phone app and packs it into one file, src/ui/page.json. Runs after npm install.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../web/', import.meta.url));
const run = (...args) => execFileSync(args[0], args.slice(1), { cwd: web, stdio: 'inherit', shell: process.platform === 'win32' });
if (!existsSync(`${web}node_modules/vite`)) run('npm', 'ci', '--no-audit', '--no-fund');
run('npx', 'vite', 'build', '--mode', 'phone', '--logLevel', 'warn');

const assets = `${web}dist-phone/assets/`;
const read = (ending) => readdirSync(assets).filter((f) => f.endsWith(ending)).map((f) => readFileSync(assets + f, 'utf8')).join('\n');
// Only these addresses can be reached from the page: the three AI services.
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src https://openrouter.ai https://generativelanguage.googleapis.com https://api.mistral.ai; base-uri 'none'; form-action 'none'";
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta http-equiv="Content-Security-Policy" content="${policy}"><title>Cirrus</title><style>${read('.css')}</style></head><body><div id="root"></div><script type="module">${read('.js').replaceAll('</script', '<\\/script')}</script></body></html>`;
writeFileSync(fileURLToPath(new URL('../src/ui/page.json', import.meta.url)), JSON.stringify({ html }));
console.log(`Phone page: ${Math.round(html.length / 1024)} KB`);
