import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
function files(root) { return readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(root,e.name)):/\.(mjs|js)$/.test(e.name)?[join(root,e.name)]:[]); }
let count=0;
for(const file of ['server','scripts','public','tests'].flatMap(files)) {
  const result=spawnSync(process.execPath,['--check',file],{stdio:'inherit'});
  if(result.status!==0)process.exit(result.status||1);count++;
}
console.log(`Syntax checked ${count} JavaScript modules`);
