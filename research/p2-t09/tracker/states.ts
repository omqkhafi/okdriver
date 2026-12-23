// What each statement makes the tracker say. Run first: it creates the tables calls.ts uses.
import { open } from "./probe.ts";
for (const [name, port] of [["mysql", 33060], ["maria", 33070]] as const) {
  console.log("=====", name);
  const c = await open(port), r = await open(port);
  console.log("caps session track", !!(c.caps & 0x800000));
  const q = async (s: string, x = c, code = 3) => console.log((x === c ? "" : "  rival ") + s.slice(0, 70).padEnd(70), await x.query(s, code));
  await q("drop table if exists t, d"); await q("drop procedure if exists p"); await q("drop procedure if exists p2"); await q("drop procedure if exists p3");
  await q("create table t (id int primary key, v int) engine=innodb");
  await q("insert into t values (1,0),(2,0)");
  await q("SET SESSION session_track_transaction_info='STATE'");
  for (const s of ["START TRANSACTION", "START TRANSACTION", "select 1", "BEGIN", "insert into t values (3,0)", "BEGIN", "select * from t", "START TRANSACTION", "insert into t values (4,0)", "create table d (i int)", "START TRANSACTION", "insert into t values (5,0)", "commit", "START TRANSACTION", "rollback", "START TRANSACTION", "insert into t values (6,0)", "rollback and chain", "insert into t values (7,0)", "commit and chain", "rollback", "START TRANSACTION", "insert into t values (1,0)", "rollback", "START TRANSACTION", "select * from t for update", "START TRANSACTION", "rollback"]) await q(s);
  await q("", c, 0x0e);
  await q("create procedure p() begin create table if not exists d (i int); update t set v=1 where id=2; end");
  await q("create procedure p2() begin create table if not exists d (i int); start transaction; update t set v=1 where id=2; end");
  await q("create procedure p3() begin update t set v=1 where id=2; end");
  await q("delete from t where id>2");
  for (const [proc, label] of [["p3", "plain deadlock"], ["p", "ddl then autocommit deadlock"], ["p2", "ddl, begin, deadlock"]]) {
    console.log("---", label);
    await q("drop table if exists d");
    await q("START TRANSACTION", r); await q("insert into t values (10,0),(11,0),(12,0),(13,0),(14,0),(15,0),(16,0)", r); await q("update t set v=2 where id=2", r);
    await q("START TRANSACTION"); await q("update t set v=1 where id=1");
    if (proc === "p3") { const blocked = r.query("update t set v=2 where id=1"); await Bun.sleep(300); await q(`call ${proc}()`); await blocked; }
    else {
      // DDL commits and frees row 1; rival takes it, then waits for the procedure
      const call = c.query(`call ${proc}()`); await Bun.sleep(1000);
      await q("update t set v=2 where id=1", r);
      console.log("call ->", await Promise.race([call, Bun.sleep(3000).then(() => "still waiting")]));
      await q("rollback", r);
      await call;
    }
    await q("", c, 0x0e); await q("rollback", r); await q("rollback"); await q("delete from t where id>2");
  }
  c.close(); r.close();
}
