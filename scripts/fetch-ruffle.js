// Copy the Ruffle web build from node_modules into public/ruffle so the
// local server can serve it. Run automatically by `npm start` / dist scripts.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'node_modules', '@ruffle-rs', 'ruffle');
const dst = path.join(__dirname, '..', 'public', 'ruffle');
if (!fs.existsSync(path.join(src, 'ruffle.js'))) {
  console.error('Ruffle not installed. Run: npm install');
  process.exit(1);
}
fs.mkdirSync(dst, { recursive: true });
for (const f of fs.readdirSync(src)) {
  if (/\.(js|wasm|json|md)$/.test(f) || f.startsWith('LICENSE'))
    fs.copyFileSync(path.join(src, f), path.join(dst, f));
}
console.log('Ruffle copied to public/ruffle');
