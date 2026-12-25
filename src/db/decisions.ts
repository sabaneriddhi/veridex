import type { Pool } from "pg";
import { readAnswer } from "@/engine/decision";
import { isPlace, trustedHomes, type TrustedFieldName } from "@/engine/trust";
import { loadImport } from "./imports";

export type Answer = {
  /** First row of the home in this import, and the field in question. */
  row: number;
  field: string;
  action: "approve" | "edit" | "reject" | "reopen";
  value: string | null;
  note: string | null;
  by: string;
  /** The issues the person was looking at. If they have changed since, the answer is refused. */
  issueIds: string[];
};
export type AnswerResult = { ok: true } | { ok: false; reason: "missing" | "changed" | "invalid"; error: string };

const ROLLED_BACK = "This import was rolled back, so it can no longer be reviewed.";
const CHANGED = "This question changed while you were looking at it. The page now shows the latest version.";

/**
 * Saves one person's answer against every issue it settles, or against none.
 * Nothing is overwritten: each answer is a new row, and database triggers add it to the audit history.
 */
export async function saveAnswer(pool: Pool, importId: string, answer: Answer): Promise<AnswerResult> {
  const db = await pool.connect();
  let failure: Error | undefined;
  const refuse = async (reason: "missing" | "changed" | "invalid", error: string): Promise<AnswerResult> => {
    await db.query("rollback");
    return { ok: false, reason, error };
  };
  try {
    await db.query("begin");
    // The same lock as saving an import, so no answer or new file can slip in between reading and writing.
    await db.query("select pg_advisory_xact_lock(hashtext('veridex.imports'))");
    const saved = await loadImport(db, importId);
    if (!saved) return await refuse("missing", "This import does not exist.");

    if (saved.rolledBack) return await refuse("changed", ROLLED_BACK);

    const home = trustedHomes(saved.preview.records, saved.others).find((h) => h.row === answer.row);
    const reopening = answer.action === "reopen";
    const question = home?.open.find((q) => q.field === answer.field);
    const target = reopening ? home?.decided.find((d) => d.field === answer.field) : question;
    if (!target || target.issueIds.length === 0 || [...target.issueIds].sort().join() !== [...answer.issueIds].sort().join()) {
      return await refuse("changed", CHANGED);
    }

    let value: string | null = null;
    if (answer.action === "approve") {
      if (!question!.candidates.some((c) => String(c.value) === answer.value)) return await refuse("invalid", "This is not one of the suggested values.");
      value = answer.value;
    } else if (!reopening && isPlace(question!.field)) {
      return await refuse("invalid", "An address can only be approved here. To change it, correct the file and import it again.");
    } else if (answer.action === "edit") {
      const read = readAnswer(question!.field as TrustedFieldName, answer.value ?? "", question!.place);
      if ("error" in read) return await refuse("invalid", read.error);
      value = read.value;
    }

    await db.query(
      `insert into review_decisions (issue_id, action, value, note, decided_by)
       select issue_id, $2, $3, $4, $5 from unnest($1::bigint[]) as issue_id order by issue_id`,
      [target.issueIds, answer.action, value, answer.note, answer.by],
    );
    await db.query("commit");
    return { ok: true };
  } catch (error) {
    failure = error as Error;
    await db.query("rollback").catch(() => {});
    if ((error as { code?: string }).code === "23001") return { ok: false, reason: "changed", error: ROLLED_BACK };
    throw error;
  } finally {
    db.release(failure);
  }
}

export type HistoryEntry = {
  at: string; by: string; action: string; field: string; address: string | null; value: string | null; note: string | null;
};

/** The latest review activity on the homes in this import, read from the audit history. */
export async function reviewHistory(pool: Pool, importId: string, limit = 50): Promise<HistoryEntry[]> {
  const { rows } = await pool.query(
    `with mine as (
       select n.id, n.home_id from normalized_records n join source_records s on s.id = n.source_record_id where s.import_id = $1)
     select a.occurred_at, a.actor, a.action, a.field, a.new_value, a.reason, min(n.address) as address
     from audit_events a join normalized_records n on n.id = a.normalized_record_id
     where a.action like 'review.%' and (n.id in (select id from mine) or n.home_id in (select home_id from mine))
     -- One answer can settle several issues. They share a time, and are shown once.
     group by a.occurred_at, a.actor, a.action, a.field, a.new_value, a.reason, coalesce(n.home_id::text, n.id::text)
     order by a.occurred_at desc, max(a.id) desc limit $2`, [importId, limit]);
  return rows.map((r) => ({
    at: r.occurred_at.toISOString(), by: r.actor, action: r.action.replace("review.", ""), field: r.field,
    address: r.address, value: r.new_value, note: r.reason,
  }));
}
