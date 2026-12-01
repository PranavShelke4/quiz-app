"use client";

import { ArrowDown, ArrowUp, Copy, CopyPlus, Download, Eye, FileQuestion, Lock, Pencil, Plus, Rocket, Trash2, Upload, Wrench, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Alert, Badge, Card, Checkbox, EmptyState, Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { TBody, TD, TH, THead, TR, Table } from "@/components/ui/table";
import { ApiClientError, api } from "@/lib/api/client";
import { toCsv } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { readXlsx } from "@/lib/question-xlsx";
import type { AdminQuestionDTO } from "@/services/question.service";

type OptionId = "A" | "B" | "C" | "D" | "E" | "F";
const IDS: OptionId[] = ["A", "B", "C", "D", "E", "F"];
const MIN_OPTIONS = 2;
/** Mirrors MAX_VARIANTS_PER_DAY on the server. */
const MAX_VERSIONS = 10;
const MAX_OPTIONS = IDS.length;
const keyOf = (q: AdminQuestionDTO) => (q.correctOptionIds?.length ? q.correctOptionIds : [q.correctOptionId]) as OptionId[];

interface CompInfo {
  id: string;
  name: string;
  status: string;
  durationDays: number;
  /** Days <= this have opened and are locked (only corrections allowed). */
  lockedThroughDay: number;
  currentDay?: number | null;
  pointsPerCorrectAnswer: number;
}

type Draft = {
  dayNumber: number;
  questionText: string;
  options: { id: OptionId; text: string }[];
  correctOptionIds: OptionId[];
  explanation: string;
  category: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  points: number | null;
  status: "DRAFT" | "PUBLISHED";
};

function emptyDraft(day: number): Draft {
  return {
    dayNumber: day,
    questionText: "",
    options: IDS.slice(0, 4).map((id) => ({ id, text: "" })),
    correctOptionIds: ["A"],
    explanation: "",
    category: "General",
    difficulty: "MEDIUM",
    points: null,
    status: "DRAFT",
  };
}

export function QuestionManager({ comp, questions }: { comp: CompInfo; questions: AdminQuestionDTO[] }) {
  const params = useSearchParams();
  const { pending, fire } = useAction();
  // Question pools: a day can hold several versions; each participant gets one of them.
  const byDay = new Map<number, AdminQuestionDTO[]>();
  for (const q of [...questions].sort((a, b) => a.dayNumber - b.dayNumber || a.variant - b.variant)) byDay.set(q.dayNumber, [...(byDay.get(q.dayNumber) ?? []), q]);
  const allDays = Array.from({ length: comp.durationDays }, (_, i) => i + 1);
  const freeDays = allDays.filter((d) => !byDay.has(d) && d > comp.lockedThroughDay);
  /** Upcoming days that can take a (new version of a) question. */
  const openDays = allDays.filter((d) => d > comp.lockedThroughDay && (byDay.get(d)?.length ?? 0) < MAX_VERSIONS);
  const versionCounts = new Map([...byDay].map(([d, v]) => [d, v.length]));
  // Deep links from the dashboard quick actions (?new=1 / ?import=1) seed the initial state.
  const [editor, setEditor] = useState<{ id?: string; draft: Draft } | null>(() =>
    params.get("new") === "1" && (freeDays[0] ?? openDays[0]) ? { draft: emptyDraft((freeDays[0] ?? openDays[0])!) } : null,
  );
  const [preview, setPreview] = useState<AdminQuestionDTO | null>(null);
  const [toDelete, setToDelete] = useState<AdminQuestionDTO | null>(null);
  const [correcting, setCorrecting] = useState<AdminQuestionDTO | null>(null);
  const [importOpen, setImportOpen] = useState(() => params.get("import") === "1");
  const [dupFor, setDupFor] = useState<AdminQuestionDTO | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  const readOnly = comp.status === "COMPLETED" || comp.status === "ARCHIVED";
  const isLocked = (day: number) => readOnly || day <= comp.lockedThroughDay;
  const drafts = questions.filter((q) => q.status === "DRAFT" && !isLocked(q.dayNumber)).length;
  // Deleting is only possible while the competition is a draft and the day hasn't opened.
  const canDelete = (q: AdminQuestionDTO) => comp.status === "DRAFT" && !isLocked(q.dayNumber);
  const deletable = questions.filter(canDelete);
  const selectedIds = deletable.filter((q) => selected.has(q.id)).map((q) => q.id);
  const allSelected = deletable.length > 0 && selectedIds.length === deletable.length;
  const toggleOne = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const swap = (a: AdminQuestionDTO, b: AdminQuestionDTO | undefined) => {
    if (!b) return toast.error("Both days need a question to swap. Edit the day number instead.");
    return fire(`swap-${a.id}`, `/api/admin/questions/${a.id}`, { body: { action: "swap", otherQuestionId: b.id } }, `Swapped day ${a.dayNumber} and day ${b.dayNumber}.`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {byDay.size} of {comp.durationDays} days have a question
          {questions.length > byDay.size && ` · ${questions.length} versions in total`} · {questions.filter((q) => q.status === "PUBLISHED").length} published
        </p>
        {!readOnly && (
          <div className="flex flex-wrap gap-2">
            {selectedIds.length > 0 && (
              <Button variant="danger" size="sm" onClick={() => setBulkDeleteOpen(true)}>
                <Trash2 /> Delete {selectedIds.length} selected
              </Button>
            )}
            {drafts > 0 && (
              <Button variant="outline" size="sm" loading={pending === "publish-all"} onClick={() => fire("publish-all", "/api/admin/questions/publish-all", { body: { competitionId: comp.id } }, "Draft questions published.")}>
                <Rocket /> Publish {drafts} draft{drafts === 1 ? "" : "s"}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <Upload /> Import CSV / Excel
            </Button>
            <Button size="sm" disabled={!openDays.length} onClick={() => setEditor({ draft: emptyDraft((freeDays[0] ?? openDays[0])!) })}>
              <Plus /> Add question
            </Button>
          </div>
        )}
      </div>

      {questions.length === 0 ? (
        <EmptyState
          icon={<FileQuestion />}
          title="No questions added yet."
          description="Add your first question or import questions from a CSV or Excel (.xlsx) file."
          action={
            !readOnly && (
              <div className="flex gap-2">
                <Button onClick={() => setEditor({ draft: emptyDraft(1) })}><Plus /> Add question</Button>
                <Button variant="outline" onClick={() => setImportOpen(true)}><Upload /> Import CSV / Excel</Button>
              </div>
            )
          }
        />
      ) : (
        <Card>
          <Table>
            <THead>
              <tr>
                {comp.status === "DRAFT" && (
                  <TH className="w-10">
                    <Checkbox
                      aria-label="Select all deletable questions"
                      checked={allSelected}
                      disabled={!deletable.length}
                      onChange={(e) => setSelected(e.target.checked ? new Set(deletable.map((q) => q.id)) : new Set())}
                    />
                  </TH>
                )}
                <TH className="w-16">Day</TH>
                <TH>Question</TH>
                <TH className="hidden md:table-cell">Category</TH>
                <TH className="hidden md:table-cell">Difficulty</TH>
                <TH className="hidden sm:table-cell">Answer</TH>
                <TH className="hidden sm:table-cell">Points</TH>
                <TH>Status</TH>
                <TH className="text-right">Actions</TH>
              </tr>
            </THead>
            <TBody>
              {allDays.map((day) => {
                const versions = byDay.get(day) ?? [];
                if (!versions.length) {
                  return (
                    <TR key={`empty-${day}`}>
                      {comp.status === "DRAFT" && <TD />}
                      <TD className="tabular-nums text-muted-foreground">{day}</TD>
                      <TD colSpan={6} className="text-sm text-muted-foreground">
                        {isLocked(day) ? "No question (day has passed)" : "No question yet"}
                      </TD>
                      <TD className="text-right">
                        {!isLocked(day) && (
                          <Button size="sm" variant="ghost" onClick={() => setEditor({ draft: emptyDraft(day) })}>
                            <Plus /> Add
                          </Button>
                        )}
                      </TD>
                    </TR>
                  );
                }
                const locked = isLocked(day);
                const pooled = versions.length > 1;
                return versions.map((q, vi) => (
                  <TR key={q.id} className={cn(selected.has(q.id) && "bg-primary-soft/40", vi > 0 && "border-t-0")}>
                    {comp.status === "DRAFT" && (
                      <TD>
                        {canDelete(q) && <Checkbox aria-label={`Select day ${day}`} checked={selected.has(q.id)} onChange={() => toggleOne(q.id)} />}
                      </TD>
                    )}
                    <TD className="tabular-nums font-medium">
                      {vi === 0 ? day : <span className="sr-only">{day}</span>}
                      {pooled && <span className="ml-1 rounded bg-muted px-1 text-[10px] font-semibold text-muted-foreground" title={`Version ${q.variant} of ${versions.length}`}>v{q.variant}</span>}
                    </TD>
                    <TD className="max-w-md">
                      <p className="line-clamp-2 text-sm">{q.questionText}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {q.options.length} options{keyOf(q).length > 1 ? " · multiple answers" : ""}
                        <span className="sm:hidden"> · answer {keyOf(q).join(", ")} · {q.points ?? comp.pointsPerCorrectAnswer} pt</span>
                      </p>
                    </TD>
                    <TD className="hidden md:table-cell"><Badge>{q.category}</Badge></TD>
                    <TD className="hidden text-xs md:table-cell">{q.difficulty}</TD>
                    <TD className="hidden font-mono text-xs sm:table-cell">{keyOf(q).join(", ")}</TD>
                    <TD className="hidden text-xs tabular-nums sm:table-cell">
                      {q.points ?? <span className="text-muted-foreground">{comp.pointsPerCorrectAnswer} (default)</span>}
                    </TD>
                    <TD>
                      <div className="flex items-center gap-1">
                        <Badge tone={q.status === "PUBLISHED" ? "success" : "warning"}>{q.status}</Badge>
                        {locked && <Lock className="size-3.5 text-muted-foreground" aria-label="Locked" />}
                      </div>
                    </TD>
                    <TD>
                      <div className="flex justify-end gap-0.5">
                        <Button variant="ghost" size="icon" aria-label={`Preview day ${day}`} onClick={() => setPreview(q)}><Eye /></Button>
                        {locked ? (
                          !readOnly || comp.status === "COMPLETED" ? (
                            <Button variant="ghost" size="icon" aria-label={`Issue correction for day ${day}`} title="Issue correction" onClick={() => setCorrecting(q)}><Wrench /></Button>
                          ) : null
                        ) : (
                          <>
                            {vi === 0 && (
                              <>
                                <Button variant="ghost" size="icon" aria-label={`Move day ${day} earlier`} title="Swap with the previous day (all versions)" disabled={day === 1 || isLocked(day - 1) || day === comp.currentDay} onClick={() => swap(q, byDay.get(day - 1)?.[0])}><ArrowUp /></Button>
                                <Button variant="ghost" size="icon" aria-label={`Move day ${day} later`} title="Swap with the next day (all versions)" disabled={day === comp.durationDays || day === comp.currentDay} onClick={() => swap(q, byDay.get(day + 1)?.[0])}><ArrowDown /></Button>
                              </>
                            )}
                            <Button variant="ghost" size="icon" aria-label={`Edit day ${day}`} onClick={() => setEditor({ id: q.id, draft: { dayNumber: q.dayNumber, questionText: q.questionText, explanation: q.explanation, category: q.category, points: q.points, options: q.options as Draft["options"], correctOptionIds: keyOf(q), difficulty: q.difficulty as Draft["difficulty"], status: q.status as Draft["status"] } })}><Pencil /></Button>
                            {q.status === "DRAFT" ? (
                              <Button variant="ghost" size="icon" aria-label={`Publish day ${day}`} title="Publish" onClick={() => fire(`pub-${q.id}`, `/api/admin/questions/${q.id}`, { body: { action: "publish" } }, "Question published.")}><Rocket /></Button>
                            ) : (
                              comp.status === "DRAFT" && (
                                <Button variant="ghost" size="sm" onClick={() => fire(`unpub-${q.id}`, `/api/admin/questions/${q.id}`, { body: { action: "unpublish" } }, "Question unpublished.")}>Unpublish</Button>
                              )
                            )}
                            {comp.status === "DRAFT" && (
                              <Button variant="ghost" size="icon" aria-label={`Delete day ${day}`} onClick={() => setToDelete(q)}><Trash2 /></Button>
                            )}
                          </>
                        )}
                        {!readOnly && openDays.length > 0 && (
                          <Button variant="ghost" size="icon" aria-label={`Duplicate day ${day}`} title="Duplicate" onClick={() => setDupFor(q)}><Copy /></Button>
                        )}
                        {!locked && vi === versions.length - 1 && versions.length < MAX_VERSIONS && (
                          <Button variant="ghost" size="icon" aria-label={`Add another version of day ${day}`} title="Add another version (question pool)" onClick={() => setEditor({ draft: emptyDraft(day) })}><CopyPlus /></Button>
                        )}
                      </div>
                    </TD>
                  </TR>
                ));
              })}
            </TBody>
          </Table>
        </Card>
      )}

      {editor && <QuestionEditor comp={comp} editor={editor} openDays={openDays} versionCounts={versionCounts} onClose={() => setEditor(null)} />}

      <Dialog open={!!preview} onClose={() => setPreview(null)} title={`Preview — Day ${preview?.dayNumber}`} description="Exactly what participants see. The correct answer and explanation are hidden.">
        {preview && (
          <div className="space-y-4">
            <p className="text-lg font-semibold">{preview.questionText}</p>
            {keyOf(preview).length > 1 && <p className="text-sm font-medium text-primary">Select all that apply — every correct option is needed to score.</p>}
            <div className="grid grid-cols-1 gap-2">
              {preview.options.map((o) => (
                <div key={o.id} className="flex items-center gap-3 rounded-xl border px-4 py-3">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-sm font-semibold">{o.id}</span>
                  <span className="text-sm">{o.text}</span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{preview.points ?? comp.pointsPerCorrectAnswer} point(s) · {preview.category}</p>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        title={`Delete the day ${toDelete?.dayNumber} question?`}
        description="This action cannot be easily undone."
        confirmLabel="Delete question"
        loadingLabel="Deleting…"
        onConfirm={async () => {
          if (!toDelete) return;
          await fire(`del-${toDelete.id}`, `/api/admin/questions/${toDelete.id}`, { method: "DELETE" }, "Question deleted.");
          setToDelete(null);
        }}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        title={`Delete ${selectedIds.length} question${selectedIds.length === 1 ? "" : "s"}?`}
        description="The selected questions are removed permanently. This action cannot be undone."
        confirmLabel={`Delete ${selectedIds.length}`}
        loadingLabel="Deleting…"
        onConfirm={async () => {
          const r = await fire<{ deleted: number }>("bulk-del", "/api/admin/questions/bulk-delete", { body: { competitionId: comp.id, ids: selectedIds } });
          if (r) {
            toast.success(`${r.deleted} question${r.deleted === 1 ? "" : "s"} deleted.`);
            setSelected(new Set());
            setBulkDeleteOpen(false);
          }
        }}
      />

      {correcting && <CorrectionDialog q={correcting} onClose={() => setCorrecting(null)} />}
      {importOpen && <ImportDialog comp={comp} onClose={() => setImportOpen(false)} />}
      {dupFor && <DuplicateDialog q={dupFor} freeDays={openDays} onClose={() => setDupFor(null)} />}
    </div>
  );
}

function QuestionEditor({
  comp,
  editor,
  openDays,
  versionCounts,
  onClose,
}: {
  comp: CompInfo;
  editor: { id?: string; draft: Draft };
  openDays: number[];
  versionCounts: Map<number, number>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [d, setD] = useState<Draft>(editor.draft);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const days = editor.id ? [...new Set([editor.draft.dayNumber, ...openDays])].sort((a, b) => a - b) : openDays;
  const isTodayEdit = Boolean(editor.id && comp.currentDay === editor.draft.dayNumber);
  const existing = (day: number) => (versionCounts.get(day) ?? 0) - (editor.id && day === editor.draft.dayNumber ? 1 : 0);

  const setOptions = (options: Draft["options"], correctOptionIds: OptionId[]) => setD({ ...d, options, correctOptionIds });
  const toggleCorrect = (id: OptionId) =>
    setD({ ...d, correctOptionIds: d.correctOptionIds.includes(id) ? d.correctOptionIds.filter((x) => x !== id) : [...d.correctOptionIds, id] });
  const addOption = () => setOptions([...d.options, { id: IDS[d.options.length]!, text: "" }], d.correctOptionIds);
  // Removing an option re-letters the ones after it, and keeps the answer key pointing at the same texts.
  const removeOption = (index: number) => {
    const kept = d.options.filter((_, j) => j !== index);
    const options = kept.map((o, k) => ({ id: IDS[k]!, text: o.text }));
    const correct = kept.flatMap((o, k) => (d.correctOptionIds.includes(o.id) ? [IDS[k]!] : []));
    setOptions(options, correct);
  };
  const trueFalse = () => setOptions([{ id: "A", text: "True" }, { id: "B", text: "False" }], ["A"]);

  async function save() {
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      if (editor.id) {
        const { status: _status, ...rest } = d;
        void _status;
        await api(`/api/admin/questions/${editor.id}`, { method: "PATCH", body: rest });
      } else {
        await api("/api/admin/questions", { body: { ...d, competitionId: comp.id } });
      }
      toast.success(editor.id ? "Question saved." : "Question created.");
      router.refresh();
      onClose();
    } catch (e) {
      if (e instanceof ApiClientError) {
        setErrors(e.fieldErrors);
        setFormError(e.message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      side="right"
      onClose={onClose}
      title={editor.id ? `Edit question — Day ${editor.draft.dayNumber}` : "New question"}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy} loadingText="Saving…">{editor.id ? "Save question" : "Create question"}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {formError && <Alert tone="danger">{formError}</Alert>}
        {isTodayEdit && (
          <Alert tone="info">
            You are editing today&apos;s question. Changing the correct answer or points will automatically recalculate any answers already submitted today.
          </Alert>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field
            id="q-day"
            label="Day"
            error={errors.dayNumber}
            hint={isTodayEdit ? "Today's question stays on today's day." : existing(d.dayNumber) > 0 ? `Adds version ${existing(d.dayNumber) + 1} — each participant gets one version. Keep versions similar in difficulty and points.` : undefined}
          >
            <Select id="q-day" value={d.dayNumber} disabled={isTodayEdit} onChange={(e) => setD({ ...d, dayNumber: Number(e.target.value) })}>
              {days.map((n) => (
                <option key={n} value={n}>
                  Day {n}
                  {existing(n) > 0 ? ` (has ${existing(n)} version${existing(n) === 1 ? "" : "s"})` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="q-diff" label="Difficulty">
            <Select id="q-diff" value={d.difficulty} onChange={(e) => setD({ ...d, difficulty: e.target.value as Draft["difficulty"] })}>
              <option value="EASY">Easy</option>
              <option value="MEDIUM">Medium</option>
              <option value="HARD">Hard</option>
            </Select>
          </Field>
          <Field id="q-points" label="Points for this question" hint={`Blank = competition default (${comp.pointsPerCorrectAnswer})`} error={errors.points}>
            <Input id="q-points" type="number" min={0} max={100} value={d.points ?? ""} onChange={(e) => setD({ ...d, points: e.target.value === "" ? null : Number(e.target.value) })} />
          </Field>
        </div>
        <Field id="q-text" label="Question" error={errors.questionText}>
          <Textarea id="q-text" value={d.questionText} onChange={(e) => setD({ ...d, questionText: e.target.value })} maxLength={1000} />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Options — tick every correct answer</legend>
          <p className="text-xs text-muted-foreground">
            {MIN_OPTIONS}–{MAX_OPTIONS} options. Tick more than one to make it a &ldquo;select all that apply&rdquo; question — participants must pick every correct option to score.
          </p>
          {errors.options && <p className="text-xs text-danger">{errors.options[0]}</p>}
          {errors.correctOptionIds && <p className="text-xs text-danger">{errors.correctOptionIds[0]}</p>}
          {d.options.map((o, i) => (
            <div key={o.id} className="flex items-center gap-2">
              <label className="flex shrink-0 items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={d.correctOptionIds.includes(o.id)} onChange={() => toggleCorrect(o.id)} className="size-4 accent-[var(--primary)]" aria-label={`Option ${o.id} is correct`} />
                {o.id}
              </label>
              <Input aria-label={`Option ${o.id} text`} value={o.text} maxLength={300} onChange={(e) => setD({ ...d, options: d.options.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })} />
              <Button variant="ghost" size="icon" aria-label={`Remove option ${o.id}`} disabled={d.options.length <= MIN_OPTIONS} onClick={() => removeOption(i)}>
                <X />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" size="sm" disabled={d.options.length >= MAX_OPTIONS} onClick={addOption}>
              <Plus /> Add option
            </Button>
            <Button variant="ghost" size="sm" onClick={trueFalse}>True / False</Button>
          </div>
          {d.correctOptionIds.length === 0 && <p className="text-xs text-warning">Tick at least one correct option.</p>}
        </fieldset>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="q-cat" label="Category" error={errors.category}>
            <Input id="q-cat" value={d.category} maxLength={60} onChange={(e) => setD({ ...d, category: e.target.value })} />
          </Field>
          {!editor.id && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Status</span>
              <label className="flex h-10 items-center gap-2 text-sm">
                <Checkbox checked={d.status === "PUBLISHED"} onChange={(e) => setD({ ...d, status: e.target.checked ? "PUBLISHED" : "DRAFT" })} /> Publish immediately
              </label>
            </div>
          )}
        </div>
        <Field id="q-exp" label="Explanation" hint="Shown to participants only after results are revealed.">
          <Textarea id="q-exp" value={d.explanation} maxLength={2000} onChange={(e) => setD({ ...d, explanation: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

function CorrectionDialog({ q, onClose }: { q: AdminQuestionDTO; onClose: () => void }) {
  const { run } = useAction();
  const original = keyOf(q);
  const [correct, setCorrect] = useState<OptionId[]>(original);
  const [points, setPoints] = useState<string>(q.points === null ? "" : String(q.points));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const newPoints = points === "" ? null : Number(points);
  const keyChanged = [...correct].sort().join() !== [...original].sort().join();
  const changed = (keyChanged && correct.length > 0) || newPoints !== q.points;

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Issue correction — Day ${q.dayNumber}`}
      description="Changes the answer key for everyone and recalculates every affected score. Recorded in the audit log."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            variant="danger"
            disabled={!changed || reason.trim().length < 10}
            loading={busy}
            loadingText="Recalculating…"
            onClick={async () => {
              setBusy(true);
              try {
                const res = await run<{ affectedAnswers: number }>("correct", `/api/admin/questions/${q.id}/correction`, {
                  body: { reason, ...(keyChanged ? { newCorrectOptionIds: correct } : {}), ...(newPoints !== q.points ? { newPoints } : {}) },
                });
                toast.success(`Correction applied. ${res?.affectedAnswers ?? 0} answers recalculated.`);
                onClose();
              } catch {
                /* toasted */
              } finally {
                setBusy(false);
              }
            }}
          >
            Apply correction
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm font-medium">{q.questionText}</p>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Correct option(s) (currently {original.join(", ")})</legend>
          {q.options.map((o) => (
            <label key={o.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={correct.includes(o.id as OptionId)}
                onChange={() => setCorrect((cur) => (cur.includes(o.id as OptionId) ? cur.filter((x) => x !== o.id) : [...cur, o.id as OptionId]))}
              />
              <span className="font-semibold">{o.id}.</span> {o.text}
            </label>
          ))}
          {correct.length === 0 && <p className="text-xs text-warning">Tick at least one correct option.</p>}
        </fieldset>
        <Field id="c-points" label={`Points (currently ${q.points ?? "default"})`} hint="Blank = competition default">
          <Input id="c-points" type="number" min={0} max={100} value={points} onChange={(e) => setPoints(e.target.value)} />
        </Field>
        <Field id="c-reason" label="Reason (required)" hint="At least 10 characters. Kept permanently.">
          <Textarea id="c-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
        </Field>
      </div>
    </Dialog>
  );
}

function DuplicateDialog({ q, freeDays, onClose }: { q: AdminQuestionDTO; freeDays: number[]; onClose: () => void }) {
  const { fire, pending } = useAction();
  const [day, setDay] = useState(freeDays[0] ?? 1);
  return (
    <Dialog
      open
      onClose={onClose}
      title="Duplicate question"
      description="Creates a draft copy on another day."
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button loading={pending === "dup"} loadingText="Creating…" onClick={async () => {
            const r = await fire("dup", `/api/admin/questions/${q.id}`, { body: { action: "duplicate", dayNumber: day } }, `Copied to day ${day}.`);
            if (r) onClose();
          }}>
            Duplicate
          </Button>
        </>
      }
    >
      <Field id="dup-day" label="Target day">
        <Select id="dup-day" value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {freeDays.map((n) => <option key={n} value={n}>Day {n}</option>)}
        </Select>
      </Field>
    </Dialog>
  );
}

interface ImportReport {
  totalRows: number;
  validRows: number;
  errorRows: number;
  errors: { row: number; dayNumber: string; errors: string[] }[];
  imported: number;
}

const TEMPLATE = [
  "dayNumber,question,optionA,optionB,optionC,optionD,optionE,optionF,correctOption,category,difficulty,points,explanation",
  // Points by difficulty: EASY = 1, MEDIUM = 2, HARD = 3.
  "1,What is the capital of France?,Paris,Rome,Berlin,Madrid,,,A,Geography,EASY,1,Paris has been France's capital since 508 AD.",
  "2,The Sun is a star.,True,False,,,,,A,Science,EASY,1,The Sun is a G-type main-sequence star.",
  "3,Which planet is known as the Red Planet?,Venus,Mars,Jupiter,Saturn,,,B,Science,MEDIUM,2,Iron oxide on its surface makes Mars look red.",
  "4,Which of these countries are in Europe?,Spain,Brazil,Poland,Kenya,,,A;C,Geography,MEDIUM,2,Select all that apply.",
  "5,Who wrote the play Hamlet?,Charles Dickens,William Shakespeare,Jane Austen,Mark Twain,,,B,Literature,HARD,3,Shakespeare wrote Hamlet around 1600.",
  "6,Which of these numbers are prime?,2,4,7,9,11,15,A;C;E,Math,HARD,3,Select all that apply.",
  "",
].join("\n");


function ImportDialog({ comp, onClose }: { comp: CompInfo; onClose: () => void }) {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  /** Rows read from an uploaded .xlsx file (replaces the CSV text while set). */
  const [sheet, setSheet] = useState<{ fileName: string; sheetName: string; records: Record<string, string>[] } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [opts, setOpts] = useState({ publish: false, overwrite: false, skipInvalid: false });
  const [busy, setBusy] = useState<"validate" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(dryRun: boolean) {
    setBusy(dryRun ? "validate" : "import");
    setError(null);
    try {
      const payload = sheet ? { records: sheet.records } : { csv };
      const r = await api<ImportReport>("/api/admin/questions/import", { body: { competitionId: comp.id, ...payload, dryRun, ...opts } });
      setReport(r);
      if (!dryRun) {
        toast.success(`${r.imported} question${r.imported === 1 ? "" : "s"} imported.`);
        router.refresh();
        onClose();
      }
    } catch (e) {
      if (e instanceof ApiClientError) {
        setError(e.message);
        if (e.code === "IMPORT_INVALID") setReport(e.details as ImportReport);
      }
    } finally {
      setBusy(null);
    }
  }

  function download(name: string, content: string) {
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  const canImport = report && report.validRows > 0 && (report.errorRows === 0 || opts.skipInvalid);

  return (
    <Dialog
      open
      side="right"
      onClose={onClose}
      title="Import questions from CSV or Excel"
      description={`Into ${comp.name}. The whole file is validated first; nothing is imported unless every row is valid (unless you opt in to skipping invalid rows).`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="outline" onClick={() => send(true)} disabled={!sheet && !csv.trim()} loading={busy === "validate"} loadingText="Validating…">Validate</Button>
          <Button onClick={() => send(false)} disabled={!canImport} loading={busy === "import"} loadingText="Importing…">
            Import {report ? (opts.skipInvalid ? report.validRows : report.totalRows) : ""} rows
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted">
            <Upload className="size-4" aria-hidden /> Choose file
            <input
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                e.target.value = ""; // allow re-choosing the same file after editing it
                setReport(null);
                setWarnings([]);
                setError(null);
                const name = f.name.toLowerCase();
                if (name.endsWith(".xls")) return setError("Old .xls files aren't supported. Open the file in Excel and save it as .xlsx (or CSV).");
                if (name.endsWith(".xlsx")) {
                  if (f.size > 5_000_000) return toast.error("File is too large (max 5 MB).");
                  try {
                    const res = readXlsx(await f.arrayBuffer());
                    if (res.records.length > 500) return setError(`The sheet has ${res.records.length} rows; import at most 500 at a time.`);
                    setSheet({ fileName: f.name, sheetName: res.sheetName, records: res.records });
                    setWarnings(res.warnings);
                    setCsv("");
                  } catch (err) {
                    setSheet(null);
                    setError((err as Error).message);
                  }
                  return;
                }
                if (f.size > 1_400_000) return toast.error("File is too large (max ~1.4 MB).");
                setSheet(null);
                setCsv(await f.text());
              }}
            />
          </label>
          <Button variant="ghost" size="sm" onClick={() => download("questions-template.csv", TEMPLATE)}><Download /> Template</Button>
        </div>
        {sheet ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
            <span>
              <strong>{sheet.fileName}</strong> · sheet &ldquo;{sheet.sheetName}&rdquo; · {sheet.records.length} row{sheet.records.length === 1 ? "" : "s"}
            </span>
            <Button variant="ghost" size="sm" onClick={() => { setSheet(null); setReport(null); setWarnings([]); }}>
              <X /> Remove file
            </Button>
          </div>
        ) : (
          <Field id="csv" label="CSV content" hint="Choose a .csv or .xlsx file, or paste CSV here.">
            <Textarea id="csv" value={csv} onChange={(e) => { setCsv(e.target.value); setReport(null); }} className="min-h-40 font-mono text-xs" />
          </Field>
        )}
        <p className="text-xs text-muted-foreground">
          Columns (first row): dayNumber, question, optionA, optionB (required), optionC–optionF (optional), correctOption (e.g. A, or A;C for several correct
          answers), category, difficulty (EASY/MEDIUM/HARD), points, explanation. Friendly headers like &ldquo;Day&rdquo;, &ldquo;Option A&rdquo; or
          &ldquo;Correct Answer&rdquo; also work. For Excel, only the first sheet is read. The template opens in Excel too.
        </p>
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2"><Checkbox checked={opts.publish} onChange={(e) => setOpts({ ...opts, publish: e.target.checked })} /> Publish imported questions</label>
          <label className="flex items-center gap-2"><Checkbox checked={opts.overwrite} onChange={(e) => { setOpts({ ...opts, overwrite: e.target.checked }); setReport(null); }} /> Overwrite existing questions on the same days (upcoming days only)</label>
          <label className="flex items-center gap-2"><Checkbox checked={opts.skipInvalid} onChange={(e) => setOpts({ ...opts, skipInvalid: e.target.checked })} /> Import valid rows even if some rows have errors</label>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {warnings.length > 0 && (
          <Alert tone="warning">
            <ul className="list-disc space-y-1 pl-4 text-xs">
              {warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </Alert>
        )}
        {report && (
          <div className="space-y-3 rounded-xl border p-4">
            <div className="flex flex-wrap gap-4 text-sm">
              <span><strong>{report.totalRows}</strong> rows detected</span>
              <span className="text-success"><strong>{report.validRows}</strong> valid</span>
              <span className={report.errorRows ? "text-danger" : ""}><strong>{report.errorRows}</strong> errors</span>
            </div>
            {report.errors.length > 0 && (
              <>
                <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
                  {report.errors.map((e) => (
                    <li key={e.row} className="rounded-md bg-danger-soft p-2">
                      <strong>Row {e.row}</strong> (day {e.dayNumber || "?"}): {e.errors.join("; ")}
                    </li>
                  ))}
                </ul>
                <Button variant="outline" size="sm" onClick={() => download("import-errors.csv", toCsv(["row", "dayNumber", "errors"], report.errors.map((e) => [e.row, e.dayNumber, e.errors.join("; ")])))}>
                  <Download /> Download error report
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
