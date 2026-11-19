import {readFile,writeFile,mkdir,readdir,cp} from 'node:fs/promises';
import {resolve,relative,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const assets={};const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.gif':'image/gif','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.ttf':'font/ttf','.ogg':'audio/ogg','.mp3':'audio/mpeg'};
async function scan(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,entry.name);if(entry.isDirectory())await scan(path);else assets['/'+relative(resolve(root,'public'),path)]={type:types[extname(path)]||'application/octet-stream',data:(await readFile(path)).toString('base64')};}}
await scan(resolve(root,'public'));
let source='globalThis.__SKRIBBL_ASSETS__='+JSON.stringify(assets)+';\n';
for(const file of ['dictionaries.mjs','game-core.mjs','worker/index.mjs']){let code=await readFile(resolve(root,file),'utf8');code=code.replace(/^import .*?;\n/gm,'');if(file!=='worker/index.mjs')code=code.replace(/export (const|function)/g,'$1').replace(/^export \{[^}]+\};?\n/gm,'');source+=code+'\n';}
await mkdir(resolve(root,'dist/server'),{recursive:true});await mkdir(resolve(root,'dist/.openai'),{recursive:true});await writeFile(resolve(root,'dist/server/index.js'),source);await cp(resolve(root,'.openai/hosting.json'),resolve(root,'dist/.openai/hosting.json'));await cp(resolve(root,'drizzle'),resolve(root,'dist/.openai/drizzle'),{recursive:true});
const module=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));if(typeof module.default?.fetch!=='function')throw Error('Worker fetch export missing');console.log(`Built Worker: ${Object.keys(assets).length} embedded assets, ${Buffer.byteLength(source)} bytes`);
