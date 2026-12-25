import type { Pool } from "pg";
import { conflictIssue, unaskedConflicts } from "@/engine/trust";
import { savedRecords } from "./imports";

export type RollbackResult = "done" | "missing" | "already";

/**
 * Stops an import from counting, without deleting anything. The database allows this once per import,
 * and records who did it and why. Conflicts between the imports that remain are sent to review
 * if the question about them belonged to this one.
 */
export async function rollBackImport(pool: Pool, id: string, by: string, reason: string): Promise<RollbackResult> {
  const db = await pool.connect();
  let failure: Error | undefined;
  try {
    await db.query("begin");
    // The same lock as saving imports and decisions, so none of them can work from outdated records.
    await db.query("select pg_advisory_xact_lock(hashtext('veridex.imports'))");
    const { rowCount } = await db.query(
      `update imports set status = 'rolled_back', rolled_back_by = $2, rolled_back_at = now(), rollback_reason = $3
       where id = $1 and status = 'active'`, [id, by, reason]);
    if (rowCount === 0) {
      const { rows } = await db.query("select 1 from imports where id = $1", [id]);
      await db.query("rollback");
      return rows.length > 0 ? "already" : "missing";
    }

    const { rows: homes } = await db.query<{ match_key: string }>(
      `select distinct h.match_key from homes h join normalized_records n on n.home_id = h.id
       join source_records s on s.id = n.source_record_id where s.import_id = $1`, [id]);
    const remaining = Map.groupBy(await savedRecords(db, homes.map((h) => h.match_key), id), (r) => r.homeKey);
    const issues = [...remaining.values()].flatMap((records) => unaskedConflicts(records).flatMap((conflict) =>
      records.filter((r) => r.clean[conflict.field] !== null)
        .map((r) => ({ record: r.recordId, ...conflictIssue(conflict, r.clean[conflict.field]!, "Saved files") }))));
    await db.query(
      `insert into issues (normalized_record_id, code, outcome, field, original_value, new_value, reason)
       select i.record, i.code, i.outcome, i.field, i.original, i.value, i.reason
       from jsonb_to_recordset($1) as i(record bigint, code text, outcome text, field text, original text, value text, reason text)`,
      [JSON.stringify(issues)]);
    await db.query("commit");
    return "done";
  } catch (error) {
    failure = error as Error;
    await db.query("rollback").catch(() => {});
    throw error;
  } finally {
    db.release(failure);
  }
}
