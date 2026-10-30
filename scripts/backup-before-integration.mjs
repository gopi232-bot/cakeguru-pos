import { DatabaseSync,backup } from 'node:sqlite';
import { mkdir,chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const source=new URL('../data/cakeguru.db',import.meta.url),folder=new URL('../data/backups/',import.meta.url);
await mkdir(folder,{recursive:true});
const name=`before-dashboard-integration-${new Date().toISOString().replaceAll(':','-')}.sqlite`,target=new URL(name,folder),db=new DatabaseSync(fileURLToPath(source),{readOnly:true});
try{await backup(db,fileURLToPath(target));await chmod(target,0o600);console.log(`Original application backup created: data/backups/${name}`);}finally{db.close();}
