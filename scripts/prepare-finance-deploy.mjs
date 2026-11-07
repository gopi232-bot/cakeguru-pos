// Build a private deployment bundle without publishing or committing the working repository.
// Output is under ignored tmp/ and must never be served as a public asset.
import { readFileSync,writeFileSync,readdirSync,mkdirSync } from 'node:fs';
import { resolve,join,relative,sep } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { configureWorkspace } from '../public/finance-workspace-model.js';

const root=resolve('.'),out=resolve('tmp/finance-deploy');mkdirSync(out,{recursive:true});
const files={};
function add(file) {files[relative(root,file).split(sep).join('/')]=readFileSync(file).toString('base64');}
function walk(dir,filter) {for(const item of readdirSync(dir,{withFileTypes:true})){const file=join(dir,item.name);if(item.isDirectory())walk(file,filter);else if(filter(file))add(file);}}
for(const name of ['package.json','package-lock.json'])add(join(root,name));
walk(join(root,'server'),file=>/\.(js|json|xlsx)$/.test(file));
walk(join(root,'public'),file=>/\.(js|css|html|webmanifest|svg|woff2)$/.test(file));
for(const name of ['finance-hosted.mjs'])add(join(root,'scripts',name));
const raw=Buffer.from(JSON.stringify(files));
const encoded=brotliCompressSync(raw).toString('base64');
const chunkFiles=[];
for(let at=0,index=0;at<encoded.length;at+=8192,index++){const file=`source-${String(index).padStart(3,'0')}.txt`;writeFileSync(join(out,file),encoded.slice(at,at+8192));chunkFiles.push(file);}
const db=new DatabaseSync(resolve('tmp/finance-app/workspace.sqlite'),{readOnly:true});
const state=configureWorkspace(JSON.parse(db.prepare('SELECT body FROM finance_workspace WHERE id=1').get().body));
const departments=db.prepare('SELECT id,salt,digest FROM finance_departments').all();
db.close();
if(!departments.some(d=>d.id==='owner'))throw new Error('Set the owner PIN in the local application before deploying.');
const bootstrap=Buffer.from(JSON.stringify({state,departments})).toString('base64');
const seedFiles=[];for(let at=0,index=0;at<bootstrap.length;at+=8192,index++){const file=`seed-${String(index).padStart(3,'0')}.txt`;writeFileSync(join(out,file),bootstrap.slice(at,at+8192));seedFiles.push(file);}
const loader=`const fs=require("fs"),z=require("zlib"),p=require("path"),cp=require("child_process"),c=require("crypto");const root="/app/cakeguru";fs.mkdirSync(root,{recursive:true});const keys=Array.from({length:Number(process.env.CG_SOURCE_COUNT)},(_,i)=>"CG_SOURCE_"+String(i).padStart(3,"0"));const raw=z.brotliDecompressSync(Buffer.from(keys.map(k=>process.env[k]).join(""),"base64"));if(c.createHash("sha256").update(raw).digest("hex")!==process.env.CG_SOURCE_HASH)throw Error("Source bundle integrity check failed");const files=JSON.parse(raw);for(const [name,data]of Object.entries(files)){const dest=p.resolve(root,name);if(!dest.startsWith(root+"/"))throw Error("Invalid source path");fs.mkdirSync(p.dirname(dest),{recursive:true});fs.writeFileSync(dest,Buffer.from(data,"base64"));}for(const key of keys)delete process.env[key];const seedKeys=Array.from({length:Number(process.env.FINANCE_SEED_COUNT)},(_,i)=>"FINANCE_SEED_"+String(i).padStart(3,"0"));process.env.FINANCE_BOOTSTRAP_B64=seedKeys.map(k=>process.env[k]).join("");for(const key of seedKeys)delete process.env[key];process.chdir(root);cp.execFileSync("npm",["ci","--omit=dev","--no-audit","--no-fund"],{stdio:"inherit"});import(root+"/scripts/finance-hosted.mjs").catch(()=>{console.error("Finance service could not start");process.exit(1)});`;
const metadata={chunkFiles,seedFiles,startCommand:`node -e '${loader}'`,sourceHash:createHash('sha256').update(raw).digest('hex'),sourceBytes:encoded.length,files:Object.keys(files).length};
writeFileSync(join(out,'metadata.json'),JSON.stringify(metadata));
console.log(JSON.stringify({sourceFiles:metadata.files,encodedSourceBytes:encoded.length,chunks:chunkFiles.length,ownerAccountConfigured:true,supplierCount:state.vendors.length,employeeCount:state.employees.length}));
