export function createMetrics(){
  const buckets=[50,100,250,500,1000,2500,5000],routes=new Map();let active=0;
  return {
    middleware(req,res,next){const start=performance.now();active++;let finished=false;function finish(){if(finished)return;finished=true;active--;const route=`${req.method} ${req.route?.path||'unmatched'}`;
      const row=routes.get(route)||{requests:0,errors:0,totalMs:0,buckets:Object.fromEntries(buckets.map(ms=>[ms,0])),over5000:0};const elapsed=performance.now()-start;row.requests++;if(res.statusCode>=500)row.errors++;row.totalMs+=elapsed;
      for(const limit of buckets)if(elapsed<=limit)row.buckets[limit]++;if(elapsed>5000)row.over5000++;routes.set(route,row);}
      res.once('finish',finish);res.once('close',finish);next();},
    async snapshot(db){
      const jobs=(await db.pool.query("SELECT state,count(*) AS count FROM outbox GROUP BY state")).rows;
      const exports=(await db.pool.query('SELECT state,count(*) AS count FROM report_exports GROUP BY state')).rows;
      const payments=(await db.pool.query('SELECT state,count(*) AS count FROM payment_intents GROUP BY state')).rows;
      return {scope:'This API process; counters reset on restart. No customer identifiers or raw URLs recorded.',uptimeSeconds:process.uptime(),activeRequests:active,memory:process.memoryUsage(),databasePool:{total:db.pool.totalCount,idle:db.pool.idleCount,waiting:db.pool.waitingCount},routes:Object.fromEntries(routes),jobs,exports,payments};
    },
  };
}
