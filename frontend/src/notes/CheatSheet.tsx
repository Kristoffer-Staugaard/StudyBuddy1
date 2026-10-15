// A topic's cheat sheet: its rows grouped by section ("Does not hold" last), each with the rule,
// what it lets you do, and what it was checked against. Only rows that passed their check (and,
// if you choose, that you approved) are printed; rows you wrote or edited are yours and print.

import { useState } from "react";
import { Link } from "react-router";

import { api, type NoteBlock } from "../api";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { CodeRule, InlineCode } from "./CodeRule";
import { InlineMath, MathRule } from "./Math";
import { useNotesRefresh } from "./NoteBlockCard";
import { sourceLabel } from "./noteLabels";

const APPROVED_ONLY_KEY = "studybuddy:print-approved-only";

/** "Only print approved rows", remembered on this computer (a convenience; on by default). */
export function useApprovedOnly(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(APPROVED_ONLY_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const set = (value: boolean) => {
    setOn(value);
    try {
      localStorage.setItem(APPROVED_ONLY_KEY, String(value));
    } catch {
      // private window: it just isn't remembered
    }
  };
  return [on, set];
}

/** Rows that never reach paper: not checked, failed, or wrong by truth table. */
export function printable(r: NoteBlock, approvedOnly: boolean): boolean {
  if (r.truth_table === "wrong") return false;
  if (r.made_by === "me" || r.edited_by_user) return true;
  if (r.check_status !== "checked") return false;
  return r.approved || !approvedOnly;
}

/** Sections in the order they first appear, with "Does not hold" last. */
export function bySection(rows: NoteBlock[]): [string, NoteBlock[]][] {
  const groups = new Map<string, NoteBlock[]>();
  for (const r of rows) groups.set(r.section, [...(groups.get(r.section) ?? []), r]);
  const last = (name: string) => (/^does not hold$/i.test(name.trim()) ? 1 : 0);
  return [...groups].sort((a, b) => last(a[0]) - last(b[0]));
}

const CELL = "px-3 py-2 align-top";

/** code: a programming course's sheet, whose rules are Python code (rows say so themselves; an
 * empty topic needs telling, for its first row). */
export function CheatSheetTable(props: { rows: NoteBlock[]; slug: string; approvedOnly: boolean; topicId?: number; code?: boolean }) {
  const { rows, slug, approvedOnly, topicId } = props;
  const code = props.code ?? rows.some((r) => r.rule_lang === "python");
  const [adding, setAdding] = useState(false);
  const sections = bySection(rows);
  const names = sections.map(([name]) => name);

  return (
    <div className="flex flex-col gap-3.5">
      {sections.map(([section, sectionRows]) => (
        <section
          key={section}
          className={`print-avoid overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 ${sectionRows.some((r) => printable(r, approvedOnly)) ? "" : "no-print"}`}
        >
          <h3 className="bg-[#10151c] px-4 py-2.5 text-sm font-semibold">{section}</h3>
          {/* Fixed column widths, so every section's table lines up with the others. */}
          <table className="w-full table-fixed border-collapse text-sm">
            <colgroup>
              <col className="w-36" />
              <col className="w-[40%]" />
              <col />
              <col className="no-print w-44" />
            </colgroup>
            <thead>
              <tr className="text-left text-xs text-zinc-500">
                <th className={`${CELL} pl-4 font-medium`}>Name</th>
                <th className={`${CELL} font-medium`}>{code ? "Code" : "Rule"}</th>
                <th className={`${CELL} font-medium`}>What it lets you do</th>
                <th className={`${CELL} no-print pr-4 text-right font-medium`}>Checked against</th>
              </tr>
            </thead>
            <tbody>
              {sectionRows.map((r) => (
                <CheatRow key={r.id} row={r} slug={slug} printed={printable(r, approvedOnly)} sections={names} />
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {topicId !== undefined &&
        (adding ? (
          <RowForm topicId={topicId} sections={names} code={code} onDone={() => setAdding(false)} />
        ) : (
          <button onClick={() => setAdding(true)} className="no-print self-start rounded-lg border border-dashed border-zinc-600 px-3.5 py-1.5 text-sm text-zinc-300 hover:border-zinc-400">
            + Add a row you’ve proved yourself
          </button>
        ))}
    </div>
  );
}

function CheatRow({ row: r, slug, printed, sections }: { row: NoteBlock; slug: string; printed: boolean; sections: string[] }) {
  const refresh = useNotesRefresh();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tutors = r.made_by === "tutor" && !r.edited_by_user;

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (editing) {
    return (
      <tr className="border-t border-zinc-800">
        <td colSpan={4} className="p-3">
          <RowForm row={r} sections={sections} code={r.rule_lang === "python"} onDone={() => setEditing(false)} />
        </td>
      </tr>
    );
  }

  const checked = tutors && r.check_status === "checked";
  const sources = (
    <span className="flex flex-col items-end gap-0.5" title={checked ? r.check_note : undefined}>
      {r.sources.map((s, i) => (
        <span key={`${s.material_id}-${s.pages}`}>
          {checked && i === 0 && <span className="text-emerald-300">✓ </span>}
          <Link to={`/s/${slug}/m/${s.material_id}#page=${s.first_page}`} className="text-zinc-300 underline-offset-2 hover:text-white hover:underline">
            {sourceLabel(s)}
          </Link>
        </span>
      ))}
      {r.rule_lang === "latex" && r.sources.length > 0 && r.sources.every((s) => s.kind !== "lecture") && (
        <span className="text-zinc-500">not in the lectures</span>
      )}
    </span>
  );

  return (
    <tr id={`block-${r.id}`} className={`scroll-mt-4 border-t border-zinc-800 ${printed ? "" : "no-print"} ${tutors && r.check_status === "checked" && !r.approved ? "bg-[#13213a]/40" : ""}`}>
      <td className={`${CELL} pl-4`}>{r.heading}</td>
      <td className={`${CELL} text-[15px]`}>{r.rule_lang === "python" ? <CodeRule code={r.rule_md} /> : <MathRule latex={r.rule_md} />}</td>
      <td className={`${CELL} text-zinc-300`}>{r.rule_lang === "python" ? <InlineCode text={r.body_md} /> : <InlineMath text={r.body_md} />}</td>
      <td className={`${CELL} no-print pr-4 text-right text-xs`}>
        <span className="flex flex-col items-end gap-1">
          {tutors ? (
            checked ? (
              sources
            ) : r.check_status === "failed" ? (
              <>
                <span className="text-rose-300" title={r.check_note}>Failed a check</span>
                <span className="max-w-48 text-rose-300/80">{r.check_note}</span>
              </>
            ) : (
              <>
                <span className="text-amber-300">Waiting for a check</span>
                {sources}
              </>
            )
          ) : (
            <span className="text-zinc-400">{r.made_by === "me" ? "Your row" : "Edited by you"}</span>
          )}
          {r.truth_table === "ok" && !tutors && <span className="text-emerald-300">✓ Truth table</span>}
          {r.truth_table === "wrong" && (
            <span className="max-w-48 text-rose-300" title={r.truth_table_note}>
              ✗ The truth table disagrees
            </span>
          )}
          {checked && !r.approved && (
            <span className="flex items-center gap-2" title="Checked, but you haven’t approved it yet: approve it to print it">
              <span className="text-blue-300">New</span>
              <button onClick={() => void run(() => api.approveNoteBlock(r.id))} className="rounded-md bg-zinc-100 px-2 py-0.5 font-medium text-zinc-950 hover:bg-white">
                Approve
              </button>
            </span>
          )}
          <span className="flex gap-2 text-zinc-500">
            <button onClick={() => setEditing(true)} className="hover:text-white">
              Edit
            </button>
            <button
              onClick={async () => (await confirm(`Delete the row “${r.heading}”?`, { action: "Delete", danger: true })) && void run(() => api.deleteNoteBlock(r.id))}
              className="hover:text-rose-300"
            >
              Delete
            </button>
          </span>
          {error && <span className="text-rose-300">{error}</span>}
        </span>
      </td>
    </tr>
  );
}

/** Adding a row you've proved yourself, or editing a row (which makes it yours). */
function RowForm(props: { row?: NoteBlock; topicId?: number; sections: string[]; code: boolean; onDone: () => void }) {
  const { row, topicId, sections, code, onDone } = props;
  const refresh = useNotesRefresh();
  const [section, setSection] = useState(row?.section ?? sections.at(-1) ?? "");
  const [heading, setHeading] = useState(row?.heading ?? "");
  const [rule, setRule] = useState(row?.rule_md ?? "");
  const [use, setUse] = useState(row?.body_md ?? "");
  const [error, setError] = useState<string | null>(null);
  const tutors = row !== undefined && row.made_by === "tutor" && !row.edited_by_user;

  const save = async () => {
    setError(null);
    try {
      const fields = { section: section.trim(), heading: heading.trim(), rule_md: rule.trim(), body_md: use.trim() };
      if (row) await api.updateNoteBlock(row.id, fields);
      else await api.addNoteBlock(topicId!, { kind: "cheat", ...fields });
      await refresh();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <form
      className="no-print flex flex-col gap-2.5 rounded-xl border border-zinc-700 bg-zinc-900 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Section
          <input className={inputClass} value={section} onChange={(e) => setSection(e.target.value)} list="cheat-sections" placeholder="e.g. Core laws" />
          <datalist id="cheat-sections">
            {sections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Name
          <input className={inputClass} value={heading} onChange={(e) => setHeading(e.target.value)} placeholder="e.g. Exportation" autoFocus />
        </label>
      </div>
      {code ? (
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Code (Python)
          <textarea
            className={`${inputClass} min-h-16 font-mono`}
            value={rule}
            onChange={(e) => setRule(e.target.value)}
            placeholder="xs[start:stop:step]"
            rows={Math.min(8, rule.split("\n").length + 1)}
          />
        </label>
      ) : (
        <label className="flex flex-col gap-1 text-xs text-zinc-400">
          Rule, in LaTeX (use \equiv for ≡ and \not\equiv for ≢)
          <input className={`${inputClass} font-mono`} value={rule} onChange={(e) => setRule(e.target.value)} placeholder="(p \land q) \to r \equiv p \to (q \to r)" />
        </label>
      )}
      {rule.trim() && (
        <div className="rounded-md bg-[#0f131a] px-3 py-2 text-[15px]">{code ? <CodeRule code={rule} /> : <MathRule latex={rule} />}</div>
      )}
      <label className="flex flex-col gap-1 text-xs text-zinc-400">
        What it lets you do
        <input className={inputClass} value={use} onChange={(e) => setUse(e.target.value)} placeholder="One sentence on how you use it" />
      </label>
      {(!code || tutors) && (
        <p className="text-[13px] text-zinc-400">
          {code ? "Saving makes this row yours: the tutor won’t change it again." : `StudyBuddy checks the rule with a truth table when you save${tutors ? ". Saving makes this row yours: the tutor won’t change it again." : "."}`}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        {error && <span className="mr-auto text-[13px] text-rose-300">{error}</span>}
        <button type="button" onClick={onDone} className="rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
          Cancel
        </button>
        <button type="submit" disabled={!section.trim() || !heading.trim() || !rule.trim()} className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white disabled:opacity-40">
          {row ? "Save" : "Add row"}
        </button>
      </div>
    </form>
  );
}
