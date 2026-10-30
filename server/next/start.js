import { createDatabase } from './database.js';
import { createApp } from './app.js';
const db=createDatabase();
await db.assertReady();
const app=createApp(db), host=process.env.NEXT_HOST||'127.0.0.1', port=Number(process.env.NEXT_PORT)||3100;
const server=app.listen(port,host,()=>console.log(`Local workflow application: http://${host}:${port}`));
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
  server.close(async()=>{await db.close();process.exit(0);});
  setTimeout(()=>process.exit(1),10000).unref();
});
