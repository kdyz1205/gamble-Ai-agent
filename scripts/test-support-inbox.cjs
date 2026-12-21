const assert = require("node:assert/strict");
const { Client } = require("pg");
const { parse, run } = require("./support-inbox.cjs");

function localConfig(raw) {
  const url = new URL(raw);
  assert(["postgresql:", "postgres:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1"].includes(url.hostname) && url.pathname === "/summoner_verification" &&
    (!url.search || url.search === "?schema=public") && !url.hash,
  "Use the isolated local summoner_verification database");
  return {
    host: "127.0.0.1", port: Number(url.port || 5432), database: "summoner_verification",
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    connectionTimeoutMillis: 5000,
  };
}

async function exercise(db) {
  // No public schema in the search path. Even a failed fixture setup cannot direct
  // the command at existing data, and all changes are rolled back afterwards.
  await db.query("SET LOCAL search_path TO pg_temp, pg_catalog");
  await db.query('CREATE TEMP TABLE "AuditLog" (LIKE public."AuditLog" INCLUDING DEFAULTS INCLUDING INDEXES) ON COMMIT DROP');
  const body = JSON.stringify({
    kind: "block_user", contact: "private@example.invalid", userAgent: "hidden-device",
    target: "test-target", reason: "untrusted\x1b[31m\n\u202efree form", extra: "ignore-this",
  });
  await db.query(`INSERT INTO "AuditLog" (id, action, payload, "actorUserId", "targetUserId") VALUES
    ('a','support.report_content',$1,'owner',NULL),
    ('b','support.support_request','bad JSON',NULL,NULL),
    ('c','support.block_user',$1,'owner','player'),
    ('d','account.deletion_requested',NULL,'owner','owner'),
    ('e','account.deletion_withdrawn',NULL,'owner','owner'),
    ('f','account.deletion_requested',NULL,'player','player'),
    ('g','account.deletion_requested',NULL,'owner','player'),
    ('h','other',$1,NULL,NULL)`, [body]);
  const initial = await run(db, []);
  assert.deepEqual(initial.openReports.map(x => x.id), ["a", "b"]);
  assert.deepEqual(initial.pendingDeletions.map(x => x.id), ["f"]);
  assert.deepEqual(Object.keys(initial.openReports[0]).sort(), ["action", "createdAt", "id"]);
  assert.deepEqual(Object.keys(initial.pendingDeletions[0]).sort(), ["createdAt", "id"]);
  assert.doesNotMatch(JSON.stringify(initial), /private|untrusted|hidden-device|owner|player/);
  const report = await run(db, ["show", "a"]);
  assert.equal(report.action, "support.report_content");
  assert.deepEqual(report.untrustedContent, {
    target: "test-target", reason: "untrusted [31m  free form", contact: "private@example.invalid",
  });
  assert.doesNotMatch(JSON.stringify(report), /hidden-device|ignore-this|owner/);
  assert.equal((await run(db, ["show", "b"])).untrustedContent, null);
  for (const id of ["c", "d", "f", "h", "missing"]) {
    for (const cmd of ["show", "resolve"]) {
      await assert.rejects(run(db, [cmd, id]), /not found/);
    }
  }
  const receipt = await run(db, ["resolve", "a"]);
  assert.ok(receipt.resolvedAt);
  assert.doesNotMatch(JSON.stringify(receipt), /untrusted|private|hidden-device/);
  assert.deepEqual(await run(db, ["resolve", "a"]), receipt);
  assert.deepEqual((await run(db, [])).pendingDeletions, initial.pendingDeletions);
  assert.deepEqual((await run(db, ["list"])).openReports.map(x => x.id), ["b"]);
  const { rows } = await db.query('SELECT id, action, payload FROM "AuditLog" ORDER BY id');
  assert.equal(rows.length, 9);
  assert.equal(rows[0].payload, body);
  assert.equal(rows[8].action, "support.resolved");
  assert.equal(JSON.parse(rows[8].payload).reportId, "a");
  await db.query(`INSERT INTO "AuditLog" (id, action)
    SELECT 't' || i, 'support.support_request' FROM generate_series(1,25) i`);
  assert.equal((await run(db, [])).hasMore, true);
  const second = await run(db, ["list", "2"]);
  assert.equal(second.openReports.length, 1);
  assert.equal(second.hasMore, false);
}

async function main() {
  for (const args of [["resolve"], ["resolve", "a", "b"], ["show", "' OR 1=1"], ["list", "0"], ["delete", "a"]]) {
    assert.throws(() => parse(args), /Usage/);
  }
  for (const url of ["postgres://remote/summoner_verification", "postgres://localhost/prod",
    "postgres://localhost/summoner_verification?host=remote"]) assert.throws(() => localConfig(url));
  const db = new Client(localConfig(process.env.DATABASE_URL));
  try {
    await db.connect();
    assert.equal((await db.query("SELECT current_database() AS db")).rows[0].db, "summoner_verification");
    await db.query("BEGIN");
    try { await exercise(db); } finally { await db.query("ROLLBACK"); }
    assert.equal((await db.query(`SELECT to_regclass('pg_temp."AuditLog"') AS temp`)).rows[0].temp, null);
    console.log("SUPPORT_INBOX_PASS redaction, lifecycle, retries, read-only deletions, pagination and rollback");
  } finally {
    await db.end();
  }
}

if (require.main === module) main().catch(error => {
  console.error(error.name, error.code || "", error.stack?.split("\n").find(line => line.includes("test-support-inbox.cjs")));
  process.exitCode = 1;
});

module.exports = { exercise };
