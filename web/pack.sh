#!/bin/sh
# Builds the site and packs it for vercel.com/new ("choose a file"), for when the repository isn't linked to Vercel.
set -e
cd "$(dirname "$0")"
out=$(mktemp -d)
npx vite build
mkdir "$out/public" "$out/api" && cp -r dist/. "$out/public/"
OUT="$out" node --input-type=module -e "
import fs from 'node:fs'; import ts from 'typescript';
const out = process.env.OUT;
for (const f of fs.readdirSync('api')) fs.writeFileSync(out + '/api/' + f.replace(/ts\$/, 'js'), ts.transpileModule(fs.readFileSync('api/' + f, 'utf8'), { compilerOptions: { target: 'ES2022', module: 'ESNext' } }).outputText);
const v = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
fs.writeFileSync(out + '/vercel.json', JSON.stringify({ ...v, framework: null, buildCommand: '', outputDirectory: 'public' }, null, 2));
fs.writeFileSync(out + '/package.json', JSON.stringify({ name: 'cirrus', private: true, type: 'module', dependencies: { '@vercel/blob': JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages['node_modules/@vercel/blob'].version }, engines: { node: '>=22' } }));
"
rm -f "$1"; (cd "$out" && zip -qr "$1" .)
echo "Packed $1"
