// Private database operator command. No HTTP handler or app role grants access.
// node scripts/support-inbox.cjs [list [page] | show REPORT_ID | resolve REPORT_ID]
const { Client } = require("pg");

const pageSize = 25;
const reports = "('support.report_content', 'support.support_request')";
const resolutionId = "'support.resolved:' || r.id";
const marker = `LEFT JOIN "AuditLog" m ON m.id = ${resolutionId}
  AND m.action = 'support.resolved'`;

function parse(args) {
  const [command = "list", value] = args;
  if (args.length <= 2) {
    if (command === "list" && (value === undefined || /^[1-9]\d{0,5}$/.test(value))) {
      return { command, page: Number(value ?? 1) };
    }
    if (["show", "resolve"].includes(command) && value && /^[-_A-Za-z0-9]{1,128}$/.test(value)) {
      return { command, id: value };
    }
  }
  throw new Error("Usage: node scripts/support-inbox.cjs [list [page] | show REPORT_ID | resolve REPORT_ID]");
}

async function list(db, page) {
  const bounds = [pageSize + 1, (page - 1) * pageSize];
  const open = await db.query(`
    SELECT r.id, r.action, r."createdAt"
    FROM "AuditLog" r ${marker}
    WHERE r.action IN ${reports} AND m.id IS NULL
    ORDER BY r."createdAt", r.id LIMIT $1 OFFSET $2`, bounds);
  // Match the request/withdraw ordering and owner checks in /api/account/deletion.
  const pending = await db.query(`
    SELECT id, "createdAt" FROM (
      SELECT DISTINCT ON ("actorUserId") id, action, "createdAt"
      FROM "AuditLog"
      WHERE action IN ('account.deletion_requested', 'account.deletion_withdrawn')
        AND "actorUserId" = "targetUserId"
      ORDER BY "actorUserId", "createdAt" DESC, id DESC
    ) latest WHERE action = 'account.deletion_requested'
    ORDER BY "createdAt", id LIMIT $1 OFFSET $2`, bounds);
  return {
    page, openReports: open.rows.slice(0, pageSize), pendingDeletions: pending.rows.slice(0, pageSize),
    hasMore: open.rows.length > pageSize || pending.rows.length > pageSize,
  };
}

function untrustedContent(payload) {
  let input;
  try { input = JSON.parse(payload); } catch { return null; }
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const field = (name, max) => typeof input[name] === "string" ?
    input[name].slice(0, max).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ") : "";
  return { target: field("target", 500), reason: field("reason", 2000), contact: field("contact", 320) };
}

async function run(db, args) {
  const { command, page, id } = parse(args);
  if (command === "list") return list(db, page);
  if (command === "resolve") {
    // One immutable receipt per report, including concurrent retries. Never update
    // the original, mark a block/deletion, or copy submitted text into the receipt.
    await db.query(`
      INSERT INTO "AuditLog" (id, action, payload)
      SELECT ${resolutionId}, 'support.resolved',
        json_build_object('reportId', r.id, 'databaseRole', session_user)::text
      FROM "AuditLog" r WHERE r.id = $1 AND r.action IN ${reports}
      ON CONFLICT (id) DO NOTHING`, [id]);
  }
  const { rows: [row] } = await db.query(`
    SELECT r.id, r.action, r."createdAt", m."createdAt" AS "resolvedAt"
      ${command === "show" ? ", r.payload" : ""}
    FROM "AuditLog" r ${marker}
    WHERE r.id = $1 AND r.action IN ${reports}`, [id]);
  if (!row) throw new Error("Support report not found");
  if (command === "resolve" && !row.resolvedAt) throw new Error("Resolution not confirmed");
  const { payload, ...receipt } = row;
  return command === "show" ? { ...receipt, untrustedContent: untrustedContent(payload) } : receipt;
}

async function main(args) {
  const { command } = parse(args);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Set DATABASE_URL for an authorized support operator");
  const db = new Client({ connectionString, connectionTimeoutMillis: 10000, statement_timeout: 15000 });
  try {
    await db.connect();
    await db.query(command === "resolve" ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query("SET LOCAL search_path TO pg_catalog, public");
    const result = await run(db, args);
    await db.query("COMMIT");
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await db.end(); // Closing the connection rolls back any unfinished transaction.
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    // Driver errors can contain a connection string or a row with private text.
    const safe = /^(Usage: node scripts\/support-inbox|Set DATABASE_URL|Support report not found|Resolution not confirmed)/;
    console.error(safe.test(error.message) ? error.message : "Inbox operation failed. Check database access and retry.");
    process.exitCode = 1;
  });
}

module.exports = { parse, run };
