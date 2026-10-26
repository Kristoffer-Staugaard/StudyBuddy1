// Typed client for the FastAPI backend. Types mirror backend/studybuddy/schemas.py.

export type Phase = "upcoming" | "teaching" | "break" | "exams" | "finished";
export type WeekKind = "teaching" | "break" | "exam";
export type MaterialKind = "lecture" | "sheet" | "solution" | "assignment" | "past_exam" | "reading" | "other";

export interface Week {
  start: string; // Monday, YYYY-MM-DD
  iso_year: number;
  iso_week: number;
  teaching_no: number | null;
  kind: WeekKind;
}

export interface Course {
  id: number;
  code: string;
  name: string;
  ects: number;
  language: string;
  color: string;
  editors: string[];
  exam_format: string;
  aliases: string[];
}

export interface SemesterSummary {
  id: number;
  slug: string;
  name: string;
  start_date: string;
  teaching_end_date: string;
  end_date: string;
  end_date_estimated: boolean; // a guess until you set it: itslearning's calendar has no exams
  phase: Phase;
  is_current: boolean;
}

export type Editor = "math" | "python" | "r";

export interface CourseIn {
  code: string;
  name: string;
  ects: number;
  language: string;
  color: string;
  editors: Editor[];
  exam_format: string;
  aliases: string[];
}

export interface SemesterIn {
  name: string;
  start_date: string;
  teaching_end_date: string | null; // null: 14 teaching weeks
  end_date: string | null; // null: estimated (end of June / January)
  break_weeks: string[];
  courses: CourseIn[];
}

export type SemesterPatch = Partial<Pick<SemesterIn, "name" | "start_date" | "break_weeks">> & {
  teaching_end_date?: string;
  end_date?: string;
};

export interface SuggestedCourse {
  code: string;
  other_codes: string[];
  name: string; // "" when itslearning's title doesn't include it
  color: string;
  classes: number;
  known: Course | null; // the same code in an earlier semester
}

export interface SemesterSuggestion {
  slug: string;
  name: string;
  term: string; // "forår 27"
  start_date: string;
  start_may_be_earlier: boolean;
  teaching_end_date: string;
  end_date: string; // estimated
  break_weeks: string[];
  courses: SuggestedCourse[];
}

export interface CalendarCheckItem {
  id: string;
  message: string;
  change: SemesterPatch;
}

export interface SemesterDetail extends SemesterSummary {
  today: string;
  break_weeks: string[];
  weeks: Week[]; // teaching, break and exam-period weeks
  current_week: Week | null;
  teaching_weeks_total: number;
  courses: Course[];
}

export interface Material {
  id: number;
  course_id: number;
  sheet_id: number | null; // set for exercise sheets and assignments
  week_start: string;
  kind: MaterialKind;
  title: string;
  original_filename: string;
  page_count: number;
  size_bytes: number;
  created_at: string;
}

export interface Guess {
  course_id: number | null;
  course_reason: string | null;
  week_start: string | null;
  week_reason: string | null;
  kind: MaterialKind;
  kind_reason: string;
  title: string;
}

export interface Duplicate {
  material_id: number;
  semester_slug: string;
  course_code: string;
  title: string;
  week_start: string;
}

export interface UploadAnalysis {
  upload_id: string;
  filename: string;
  size_bytes: number;
  page_count: number;
  duplicates: Duplicate[];
  guess: Guess;
}

export interface MaterialCreate {
  upload_id: string;
  filename: string;
  course_id: number;
  week_start: string;
  kind: MaterialKind;
  title: string;
}

export type MaterialUpdate = Partial<Pick<Material, "course_id" | "week_start" | "kind" | "title">>;

export type SheetKind = "exercise" | "graded" | "practice" | "test";
export type Status = "not_started" | "in_progress" | "done" | "skipped";
export type Confidence = "solo" | "hints" | "solution";
export type Effort = "S" | "M" | "L";
export type AiPolicy = "full" | "hints_only" | "no_ai";
export type ProgressState = "behind" | "on_track" | "ahead" | "no_sheets";

export interface Exercise {
  id: number;
  label: string;
  effort: Effort;
  optional: boolean;
  status: Status;
  confidence: Confidence | null;
  prompt_md: string; // the problem's text, for exercises not on a PDF (practice sets)
  rung: Rung | null; // a tutor-made practice problem's step on the ladder
}

/** The ladder a tutor-made practice set climbs. */
export type Rung = "video" | "own" | "exam" | "understand" | "example" | "gaps"; // the last three: older problems

/** A video from a series that follows the course's textbook. */
export interface Video {
  id: number;
  youtube_id: string;
  title: string;
  series: string;
  section: string | null;
}

/** A sheet exercise a practice problem gets you ready for. */
export interface PreparesFor {
  exercise_id: number;
  label: string;
  sheet_id: number;
  sheet_title: string;
  status: Status;
  confidence: Confidence | null;
}

/** A tutor-made practice problem's help, as far as you've revealed it (the rest stays hidden). */
export interface ProblemHelp {
  rung: Rung;
  rung_label: string; // "Worked example"
  topic_id: number | null;
  topic_title: string | null;
  sources: NoteSource[];
  check_status: "unchecked" | "checked" | "failed";
  check_note: string;
  hints_total: number;
  steps_total: number;
  has_answer: boolean;
  hints: string[];
  steps: string[];
  answer_md: string | null;
  asking_md: string; // "What is this asking?"
  video: (Video & { at: number; at_label: string }) | null; // the part of a video it follows
  prepares_for: PreparesFor[];
  boxes: AnswerBox[];
}

export type BoxResult = "right" | "wrong" | "inward" | "unreadable";

/** A part you enter your answer into; StudyBuddy checks it at once (the answer stays on the server). */
export interface AnswerBox {
  label: string; // "(a)"
  kind: "truth" | "formula" | "number" | "choice";
  prompt: string;
  options: string[]; // choice
  negation_inward: boolean; // formula: no ¬ in front of a quantifier or bracket
  value: string | null; // your latest entry
  result: Exclude<BoxResult, "unreadable"> | null;
  tries: number;
}

export interface Sheet {
  id: number;
  course_id: number | null; // null: a practice set not about one course
  material_id: number | null;
  week_start: string;
  title: string;
  kind: SheetKind;
  status: Status; // used while not split into exercises; for graded: done = handed in
  confidence: Confidence | null;
  due_at: string | null; // local time, "2026-10-09T23:59:00"
  opens_at: string | null; // tests: when it opens on itslearning (optional), local time
  weight_pct: number | null;
  ai_policy: AiPolicy;
  book_id: number | null; // the textbook its exercises come from ("1.1.13aceg" = Rosen §1.1 ex. 13)
  score: number | null; // graded work, once marked: score of score_max
  score_max: number | null;
  tags: string[]; // practice sets: "induction", lower case, no "#"
  made_by: "me" | "tutor"; // practice sets
  exercises: Exercise[];
}

export interface SheetCreate {
  course_id: number;
  title: string;
  kind: SheetKind;
  week_start?: string;
  due_at?: string;
  opens_at?: string | null;
  weight_pct?: number | null;
  ai_policy?: AiPolicy;
}

export type SheetUpdate = Partial<
  Pick<
    Sheet,
    "title" | "week_start" | "kind" | "status" | "confidence" | "due_at" | "opens_at" | "weight_pct" | "ai_policy" | "book_id" | "score" | "score_max"
  >
>;
export type ExerciseUpdate = Partial<Pick<Exercise, "label" | "effort" | "optional" | "status" | "confidence" | "prompt_md">>;

/** Your own problems, outside the teachers' sheets. Never counts towards progress. */
export interface PracticeSet extends Sheet {
  course_code: string | null;
  created_at: string;
}

export interface ProblemImage {
  id: number;
  url: string;
  width: number;
  height: number;
}

export interface ParsedExercise {
  label: string;
  optional: boolean;
  effort: Effort;
}

export interface CourseProgress {
  course_id: number;
  state: ProgressState;
  expected_effort: number;
  done_effort: number;
  behind_effort: number;
  weeks_behind: number | null;
  sheets_behind: number;
  current_total: number;
  current_done: number;
  unsplit_sheets: number;
  tests_overdue: number; // past their deadline and not done: these make the course "behind"
}

export interface Deadline {
  sheet_id: number;
  course_id: number;
  material_id: number | null;
  title: string;
  due_at: string;
  opens_at: string | null; // tests only
  weight_pct: number | null;
  status: Status;
  ai_policy: AiPolicy;
  exercises_total: number;
  exercises_done: number;
  score: number | null;
  score_max: number | null;
}

/** An exercise you worked on, for "Continue where you left off". */
export interface RecentExercise {
  exercise_id: number;
  label: string;
  status: Status;
  sheet_id: number;
  sheet_title: string;
  course_id: number | null;
  worked_at: string; // UTC
}

export interface RecentWork {
  last:
    | (RecentExercise & {
        next_id: number | null; // continue with: this one if not done, else the next open one
        next_label: string | null;
        still_open: string[]; // other open exercises before it on the sheet
        done: number;
        total: number;
      })
    | null;
  started: RecentExercise[]; // other exercises in progress, most recent first
}

export interface Photo {
  id: number;
  url: string;
  width: number;
  height: number;
  created_at: string;
}

export interface Answer {
  exercise_id: number;
  exercise_status: Status;
  notes_md: string;
  code: string;
  code_language: string;
  code_output: string;
  updated_at: string | null;
  photos: Photo[];
  revision_count: number;
}

export type AnswerUpdate = Partial<Pick<Answer, "notes_md" | "code" | "code_language" | "code_output">>;

export interface AnswerSummary {
  exercise_id: number;
  notes: boolean;
  code: boolean;
  photos: number;
}

export interface Revision {
  id: number;
  notes_md: string;
  code: string;
  created_at: string;
}

export interface SearchHit {
  material_id: number;
  course_id: number;
  title: string;
  kind: MaterialKind;
  week_start: string;
  page: number;
  snippet: string; // matched words wrapped in **…**
}

/** A sheet exercise that lives in the textbook, cut out of the book's page. */
export interface BookExercise {
  applies: boolean; // false: not a book exercise ("C2", or no textbook on the sheet)
  found: boolean;
  material_id: number | null; // the book
  book_title: string;
  number: string; // where it is in your copy: "2.1.7"
  parts: string; // "aceg"; "" = the whole exercise
  starred: boolean; // marked difficult in the book
  title: string | null; // OpenIntro exercises have one
  note: string | null; // edition or typo note
  message: string | null; // why it wasn't found
  page: number | null;
  images: string[]; // URLs, in reading order
  own_images: ProblemImage[]; // your own screenshots of it: shown instead of the cut-out
}

export interface InboxPdf {
  sha256: string;
  name: string;
  course_id: number | null; // guessed
}

export interface InboxItem {
  id: number;
  name: string;
  kind: "pdf" | "zip";
  sha256: string;
  size_bytes: number;
  modified_at: string;
  course_ids: number[]; // guessed courses of the new PDFs, most common first; [] = none found
  new: InboxPdf[]; // not in the library and not skipped before
  known: number; // already in the library or skipped
  error: string | null; // why it can't be added
}

export interface Inbox {
  folder: string | null; // null: the inbox is switched off
  error: string | null; // the folder can't be read
  items: InboxItem[];
}

export type SessionKind = "lecture" | "exercise_class" | "lab" | "other";

export interface SessionLink {
  type: "material" | "sheet"; // opens in the PDF viewer / in the workspace
  id: number;
  title: string;
  named: boolean; // the topic names it ("Chapter 5", "Exercise Set 2"); else it's from the same week
}

export interface ClassSession {
  id: number;
  course_id: number;
  kind: SessionKind;
  team: string | null; // "h1e"; null for lectures
  starts_at: string; // UTC ISO; show in local time
  ends_at: string;
  room: string;
  teacher: string;
  topic: string; // what the teacher wrote, often empty
  cancelled: boolean;
  links: SessionLink[];
}

export interface TimetableStatus {
  configured: boolean; // is there an itslearning calendar link in .env?
  synced_at: string | null;
  error: string | null;
}

export interface Timetable extends TimetableStatus {
  week_start: string;
  sessions: ClassSession[];
}

export interface BackupStatus {
  enabled: boolean;
  folder: string | null; // as in Finder, e.g. "iCloud Drive/StudyBuddy Backups"
  last_backup_at: string | null; // local time, no zone
  count: number;
  error: string | null; // why the last attempt failed
  stale: boolean; // none yet, or the newest is over two days old
}

export interface InboxSkip {
  sha256: string;
  filename: string;
}

export interface Progress {
  today: string;
  current_week_start: string;
  overall_state: ProgressState;
  overall_weeks_behind: number | null;
  courses: CourseProgress[];
  deadlines: Deadline[]; // hand-ins
  tests: Deadline[]; // itslearning tests, by deadline
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// Time travel for testing: open the app with ?today=2026-10-14 to pretend it's that date.
const todayOverride = new URLSearchParams(window.location.search).get("today");

export function apiUrl(path: string): string {
  const url = new URL(`/api${path}`, window.location.origin);
  if (todayOverride) url.searchParams.set("today", todayOverride);
  return url.toString();
}

function errorMessage(detail: unknown, fallback: string): string {
  if (typeof detail === "string") return detail;
  // FastAPI validation errors: [{ msg: "..." }, ...]
  if (Array.isArray(detail)) return detail.map((d) => d?.msg ?? String(d)).join("; ");
  return fallback;
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(apiUrl(path), init);
  } catch {
    throw new ApiError(0, "Can't reach the backend. Is `make dev` running?");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, errorMessage(body?.detail, res.statusText));
  }
  return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// --- Notes ---

export interface NoteSource {
  material_id: number;
  pages: string; // "2-3,5"
  first_page: number;
  title: string; // "Lecture 2"
  kind: MaterialKind;
}

export interface NoteBlock {
  id: number;
  kind: "concept" | "cheat";
  heading: string;
  body_md: string; // concept: the note (Markdown, $…$ maths); cheat row: what it lets you do
  rule_md: string; // cheat row: the rule (LaTeX, or Python code: rule_lang)
  rule_lang: "latex" | "python"; // python in a programming course whose notes come from its sheets
  section: string; // cheat row: its group
  sources: NoteSource[];
  exercise_ids: number[];
  made_by: "tutor" | "me";
  from_lecture: string | null; // the lecture whose notes run added it
  check_status: "unchecked" | "checked" | "failed";
  check_note: string;
  truth_table: "ok" | "wrong" | null;
  truth_table_note: string;
  approved: boolean; // yours, or approved by you
  edited_by_user: boolean;
  video: NoteVideo | null; // concept: the part of a video that shows it
}

/** A lecture's videos in the Library: those of the topics it added notes to. */
export interface LectureVideos {
  material_id: number;
  count: number; // different videos, over all its topics
  topics: { topic_id: number; title: string; videos: Video[] }[];
}

export interface NoteVideo extends Video {
  at: number; // seconds
  at_label: string; // "3:20"
  checked: boolean; // a second tutor chat confirmed the video shows it there
}

export interface NoteLectureRef {
  material_id: number;
  title: string;
  week_start: string;
}

export interface TopicSummary {
  id: number;
  title: string;
  summary: string;
  sections: string[]; // textbook sections: "1.3"
  lectures: NoteLectureRef[];
  blocks: number;
  waiting: number; // the tutor's blocks waiting for a check
  failed: number;
  to_approve: number;
  exercises_done: number;
  exercises_total: number;
  video_count: number; // videos on its sections, and those picked for it
}

export interface LectureEntry {
  material_id: number;
  title: string;
  week_start: string;
  done: boolean;
  summary: string;
  added_to: string[];
  new_topics: string[];
  videos: { topic_id: number; title: string; videos: number }[]; // the topics it added to that have videos
}

export interface CourseNotes {
  course_id: number;
  topics: TopicSummary[];
  from_sheets: boolean; // a programming course without lectures: notes come from its exercise sheets
  lectures: LectureEntry[]; // newest first, until this week (its sheets, if from_sheets)
  waiting: number;
  // The course's video transcripts downloaded so far, in the background (one a minute).
  transcripts: { saved: number; total: number; blocked_until: string | null };
}

export interface NoteExercise {
  id: number;
  label: string;
  sheet_id: number;
  status: Status;
  confidence: Confidence | null;
  optional: boolean;
}

export interface TopicDetail extends TopicSummary {
  course_id: number;
  from_sheets: boolean; // a programming course: cheat-sheet rules are Python code
  edited_by_user: boolean;
  exercises: NoteExercise[];
  note_blocks: NoteBlock[];
  videos: Video[]; // to watch for the topic, in series order
}

export interface CheatSheetTopic {
  topic_id: number;
  title: string;
  rows: NoteBlock[];
}

export interface ExerciseNotes {
  match: "section" | "week" | "none" | "hidden"; // hidden: graded work with no AI help
  section: string | null;
  topics: { id: number; title: string; sections: string[]; note_blocks: NoteBlock[] }[];
  course_has_notes: boolean;
  videos: Video[]; // on its section and topics, in series order
  exercise_moments: ExerciseMoment[]; // picked for this exercise by the tutor
}

/** A moment of a video picked for an exercise: a worked example like it, or an idea it needs. */
export interface ExerciseMoment extends Video {
  at: number; // seconds
  at_label: string; // "3:20"
  kind: "example" | "concept";
  shows: string; // what the video shows from there, in one line
  checked: boolean; // a second tutor session confirmed it
}

export interface NoteSearchHit {
  topic_id: number;
  topic_title: string;
  block: NoteBlock;
}

export type NoteBlockInput = Pick<NoteBlock, "heading"> & Partial<Pick<NoteBlock, "kind" | "body_md" | "rule_md" | "section">>;

// --- Ask Claude (what the Claude Desktop connector can do) ---

export type AskGroup = "unstuck" | "check" | "practice" | "notes" | "more";

export interface AskPrompt {
  name: string; // what the connector calls it, e.g. "help_with_exercise"
  title: string; // what Claude Desktop's + menu shows
  description: string;
  new_chat: boolean; // meant for a fresh chat (a second pair of eyes)
  group: AskGroup;
  changes: string; // what it changes in the app, e.g. "Only reads"
  arguments: { name: string; required: boolean; example: string }[];
}


/** Search everything (the ⌘K box). Snippets mark matches **like this**. */
export interface FindResult {
  pages: { material_id: number; course_code: string; title: string; page: number; snippet: string }[];
  notes: { topic_id: number; topic_title: string; course_code: string; block_id: number; kind: "concept" | "cheat"; heading: string; snippet: string }[];
  exercises: { sheet_id: number; exercise_id: number | null; label: string; sheet_title: string; sheet_kind: SheetKind; course_code: string | null; status: string; snippet: string }[];
  chats: { id: number; title: string; updated_at: string; snippet: string }[];
}

/** Claude's work in the background, with its activity log. */
export interface JobStep {
  at: string;
  kind: "stage" | "tool" | "result" | "text"; // stage: a new part of the job begins
  name: string; // the tool, for "tool"; the stage's label, for "stage"
  detail: string; // what went in (JSON) or came back
}

export interface ClaudeJob {
  id: number;
  kind: "split_sheets" | "import_inbox" | "notes" | "exercise_videos" | "process";
  title: string;
  status: "running" | "paused" | "done" | "failed" | "stopped"; // paused: at Claude's session limit
  steps: JobStep[];
  summary: string; // Claude's report (Markdown)
  error: string | null;
  started_at: string;
  finished_at: string | null;
  resume_at: string | null; // paused: when it continues by itself
  paused_stage_label: string | null; // paused: the stage it continues from
}

/** How much work waits for each job. */
export interface JobsWaiting {
  split_sheets: number; // sheets with a PDF and no exercises
  import_inbox: number; // new PDFs in the Inbox
  lectures: number; // lectures without notes
  fixes: number; // notes that failed their check
  check: number; // notes waiting for a check
  exercise_videos: number; // exercises waiting for video moments
  video_check: number; // exercises whose video moments wait for a check
}

/** Which Claude model and effort the chat and the background jobs use (null: Claude Code decides). */
export interface ClaudeChoice {
  model: "opus" | "sonnet" | "haiku" | "fable" | null;
  effort: "low" | "medium" | "high" | "xhigh" | "max" | null;
}
export interface ClaudeSettings {
  chat: ClaudeChoice;
  jobs: ClaudeChoice;
}

/** A saved chat from the Claude panel. */
export interface ClaudeChatSummary {
  id: number;
  key: string; // where it was started, e.g. "exercise:20"
  title: string;
  context_label: string;
  updated_at: string;
  messages: number;
}

export interface ClaudeChatDetail extends ClaudeChatSummary {
  items: { role: "user" | "assistant"; text: string; label: string | null; moved_to: string | null; tools: string[]; images: string[]; model: string | null; error: string | null }[];
}

/** A to do on the Overview, written by you. */
export interface Todo {
  id: number;
  text: string;
  done: boolean;
}

/** A copy of the Scratch page you chose to keep. drawing: the Draw tab's marks, as the page keeps them. */
export interface SavedScratch {
  id: number;
  name: string;
  notes_md: string;
  code: string;
  code_language: "python" | "r";
  drawing: unknown[];
  created_at: string;
  updated_at: string;
}
export type ScratchIn = Omit<SavedScratch, "id" | "created_at" | "updated_at">;

/** A photo sent with a message in the Claude panel (stored as JPEG). */
export const claudePhotoUrl = (id: string) => apiUrl(`/claude/photos/${id}`);

export const api = {
  semesters: () => request<SemesterSummary[]>("/semesters"),
  currentSemester: () => request<SemesterDetail>("/semesters/current"),
  semester: (slug: string) => request<SemesterDetail>(`/semesters/${slug}`),
  semesterSuggestion: () => request<SemesterSuggestion>("/semester-setup/suggestion"),
  createSemester: (body: SemesterIn) => request<SemesterDetail>("/semesters", json("POST", body)),
  updateSemester: (slug: string, patch: SemesterPatch) => request<SemesterDetail>(`/semesters/${slug}`, json("PATCH", patch)),
  deleteSemester: (slug: string) => request<void>(`/semesters/${slug}`, { method: "DELETE" }),
  addCourse: (slug: string, body: CourseIn) => request<Course>(`/semesters/${slug}/courses`, json("POST", body)),
  updateCourse: (id: number, patch: Partial<Omit<CourseIn, "code">>) => request<Course>(`/courses/${id}`, json("PATCH", patch)),
  deleteCourse: (id: number) => request<void>(`/courses/${id}`, { method: "DELETE" }),
  calendarCheck: (slug: string) => request<CalendarCheckItem[]>(`/semesters/${slug}/calendar-check`),
  applyCalendarItem: (slug: string, id: string) =>
    request<SemesterDetail>(`/semesters/${slug}/calendar-check/${encodeURIComponent(id)}/apply`, { method: "POST" }),
  dismissCalendarItem: (slug: string, id: string) =>
    request<void>(`/semesters/${slug}/calendar-check/${encodeURIComponent(id)}/dismiss`, { method: "POST" }),

  materials: (slug: string) => request<Material[]>(`/semesters/${slug}/materials`),
  /** You opened the Library: material added after `new_since` is new (null on the first visit). */
  libraryVisit: () => request<{ new_since: string | null }>("/library/visit", { method: "POST" }),
  upload: (slug: string, file: File, contextCourseId?: number, folder?: string) => {
    const form = new FormData();
    form.append("file", file);
    if (contextCourseId !== undefined) form.append("course_id", String(contextCourseId));
    if (folder) form.append("source_path", folder); // folder inside a zip: a clue for guessing
    return request<UploadAnalysis>(`/semesters/${slug}/uploads`, { method: "POST", body: form });
  },
  createMaterial: (body: MaterialCreate) => request<Material>("/materials", json("POST", body)),
  updateMaterial: (id: number, patch: MaterialUpdate) => request<Material>(`/materials/${id}`, json("PATCH", patch)),
  deleteMaterial: (id: number) => request<void>(`/materials/${id}`, { method: "DELETE" }),

  progress: (slug: string) => request<Progress>(`/semesters/${slug}/progress`),
  search: (slug: string, q: string, course?: string) =>
    request<SearchHit[]>(`/semesters/${slug}/search?${new URLSearchParams({ q, ...(course ? { course } : {}) })}`),
  sheets: (courseId: number) => request<Sheet[]>(`/courses/${courseId}/sheets`),
  createSheet: (body: SheetCreate) => request<Sheet>("/sheets", json("POST", body)),
  updateSheet: (id: number, patch: SheetUpdate) => request<Sheet>(`/sheets/${id}`, json("PATCH", patch)),
  deleteSheet: (id: number) => request<void>(`/sheets/${id}`, { method: "DELETE" }),
  completeSheet: (id: number, status: "done" | "not_started", confidence?: Confidence) =>
    request<Sheet>(`/sheets/${id}/complete`, json("POST", { status, confidence })),
  parseSpec: (spec: string) => request<ParsedExercise[]>("/exercise-spec/parse", json("POST", { spec })),
  addExercises: (sheetId: number, spec: string) => request<Sheet>(`/sheets/${sheetId}/exercises`, json("POST", { spec })),
  updateExercise: (id: number, patch: ExerciseUpdate) => request<Exercise>(`/exercises/${id}`, json("PATCH", patch)),
  deleteExercise: (id: number) => request<void>(`/exercises/${id}`, { method: "DELETE" }),

  practiceSets: () => request<PracticeSet[]>("/practice-sets"),
  /** The StudyBuddy prompts, for the Claude panel's Prompts menu. */
  prompts: () => request<AskPrompt[]>("/assistant/prompts"),
  find: (slug: string, q: string, course?: string) =>
    request<FindResult>(`/semesters/${slug}/find?${new URLSearchParams({ q, ...(course ? { course } : {}) })}`),
  /** Upload a photo to send with the next message (any common format, iPhone HEIC too). */
  uploadClaudePhoto: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ id: string; width: number; height: number }>("/claude/photos", { method: "POST", body: form });
  },
  jobs: () => request<ClaudeJob[]>("/jobs"),
  jobsWaiting: () => request<JobsWaiting>("/jobs/waiting"),
  startJob: (kind: ClaudeJob["kind"]) => request<ClaudeJob>("/jobs", json("POST", { kind })),
  stopJob: (id: number) => request<ClaudeJob>(`/jobs/${id}/stop`, { method: "POST" }),
  continueJob: (id: number) => request<ClaudeJob>(`/jobs/${id}/continue`, { method: "POST" }),
  todos: () => request<Todo[]>("/todos"),
  createTodo: (text: string) => request<Todo>("/todos", json("POST", { text })),
  updateTodo: (id: number, patch: Partial<Omit<Todo, "id">>) => request<Todo>(`/todos/${id}`, json("PATCH", patch)),
  deleteTodo: (id: number) => request<void>(`/todos/${id}`, { method: "DELETE" }),
  /** Every to do's id, first to last. */
  reorderTodos: (ids: number[]) => request<Todo[]>("/todos/order", json("PUT", { ids })),
  scratches: () => request<SavedScratch[]>("/scratches"),
  saveScratch: (body: ScratchIn) => request<SavedScratch>("/scratches", json("POST", body)),
  /** Save over an earlier copy. */
  updateScratch: (id: number, body: ScratchIn) => request<SavedScratch>(`/scratches/${id}`, json("PUT", body)),
  deleteScratch: (id: number) => request<void>(`/scratches/${id}`, { method: "DELETE" }),
  claudeSettings: () => request<ClaudeSettings>("/claude/settings"),
  saveClaudeSettings: (s: ClaudeSettings) => request<ClaudeSettings>("/claude/settings", json("PUT", s)),
  claudeStatus: () => request<{ installed: boolean; version: string | null }>("/claude/status"),
  claudeChats: (key?: string) => request<ClaudeChatSummary[]>(`/claude/chats${key !== undefined ? `?key=${encodeURIComponent(key)}` : ""}`),
  claudeChat: (id: number) => request<ClaudeChatDetail>(`/claude/chats/${id}`),
  deleteClaudeChat: (id: number) => request<void>(`/claude/chats/${id}`, { method: "DELETE" }),
  /** A prompt's message, filled in, to send to Claude. */
  renderPrompt: (name: string, args: Record<string, string>) =>
    request<{ text: string }>(`/assistant/prompts/${name}`, json("POST", { arguments: args })),
  courseNotes: (courseId: number) => request<CourseNotes>(`/courses/${courseId}/notes`),
  topic: (id: number) => request<TopicDetail>(`/topics/${id}`),
  exerciseNotes: (exerciseId: number) => request<ExerciseNotes>(`/exercises/${exerciseId}/notes`),
  lectureVideos: (slug: string) => request<LectureVideos[]>(`/semesters/${slug}/lecture-videos`),
  searchNotes: (courseId: number, q: string) => request<NoteSearchHit[]>(`/courses/${courseId}/notes/search?q=${encodeURIComponent(q)}`),
  courseCheatSheet: (courseId: number) => request<CheatSheetTopic[]>(`/courses/${courseId}/cheat-sheet`),
  updateTopic: (id: number, patch: { title?: string; summary?: string }) => request<TopicDetail>(`/topics/${id}`, json("PATCH", patch)),
  deleteTopic: (id: number) => request<void>(`/topics/${id}`, { method: "DELETE" }),
  addNoteBlock: (topicId: number, block: NoteBlockInput) => request<NoteBlock>(`/topics/${topicId}/blocks`, json("POST", block)),
  updateNoteBlock: (id: number, patch: Partial<NoteBlockInput>) => request<NoteBlock>(`/note-blocks/${id}`, json("PATCH", patch)),
  approveCheckedNotes: (topicId: number) => request<TopicDetail>(`/topics/${topicId}/approve-checked`, { method: "POST" }),
  approveNoteBlock: (id: number) => request<NoteBlock>(`/note-blocks/${id}/approve`, { method: "POST" }),
  unapproveNoteBlock: (id: number) => request<NoteBlock>(`/note-blocks/${id}/approve`, { method: "DELETE" }),
  deleteNoteBlock: (id: number) => request<void>(`/note-blocks/${id}`, { method: "DELETE" }),
  createPracticeSet: (body: { title: string; course_id: number | null; tags?: string[] }) => request<PracticeSet>("/practice-sets", json("POST", body)),
  updatePracticeSet: (id: number, patch: { title?: string; course_id?: number | null; tags?: string[] }) =>
    request<PracticeSet>(`/practice-sets/${id}`, json("PATCH", patch)),
  saveProblemText: (exerciseId: number, prompt_md: string, keepalive = false) =>
    request<Exercise>(`/exercises/${exerciseId}`, { ...json("PATCH", { prompt_md }), keepalive }),
  problemHelp: (exerciseId: number) => request<ProblemHelp>(`/exercises/${exerciseId}/help`),
  /** Show the next hint or step, or the answer. */
  revealHelp: (exerciseId: number, what: "hint" | "step" | "answer") =>
    request<ProblemHelp>(`/exercises/${exerciseId}/help/reveal`, json("POST", { what })),
  practiceSetVideos: (sheetId: number) => request<Video[]>(`/practice-sets/${sheetId}/videos`),
  checkAnswerBox: (exerciseId: number, index: number, value: string) =>
    request<{ result: BoxResult; message: string; help: ProblemHelp }>(`/exercises/${exerciseId}/help/boxes/${index}`, json("POST", { value })),
  /** A new problem (practice set) or question (test) at the end. */
  addProblem: (sheetId: number) => request<Sheet>(`/sheets/${sheetId}/problems`, { method: "POST" }),
  uploadProblemImage: (exerciseId: number, file: File | Blob) => {
    const form = new FormData();
    form.append("file", file, file instanceof File ? file.name : "screenshot");
    return request<ProblemImage>(`/exercises/${exerciseId}/problem-images`, { method: "POST", body: form });
  },

  sheet: (id: number) => request<Sheet>(`/sheets/${id}`),
  answerSummary: (sheetId: number) => request<AnswerSummary[]>(`/sheets/${sheetId}/answer-summary`),
  answer: (exerciseId: number) => request<Answer>(`/exercises/${exerciseId}/answer`),
  saveAnswer: (exerciseId: number, patch: AnswerUpdate, keepalive = false) =>
    request<Answer>(`/exercises/${exerciseId}/answer`, { ...json("PUT", patch), keepalive }),
  revisions: (exerciseId: number) => request<Revision[]>(`/exercises/${exerciseId}/revisions`),
  uploadPhoto: (exerciseId: number, file: File | Blob, name = "photo") => {
    const form = new FormData();
    form.append("file", file, file instanceof File ? file.name : name);
    return request<Photo>(`/exercises/${exerciseId}/photos`, { method: "POST", body: form });
  },
  deletePhoto: (id: number) => request<void>(`/photos/${id}`, { method: "DELETE" }),

  inbox: (slug: string) => request<Inbox>(`/semesters/${slug}/inbox`),
  /** The downloaded file itself, ready for the normal upload flow. */
  inboxFile: async (item: InboxItem) => {
    const blob = await (await send(`/inbox/${item.id}/file`)).blob();
    return new File([blob], item.name, { type: item.kind === "zip" ? "application/zip" : "application/pdf" });
  },
  ignoreInInbox: (pdfs: InboxSkip[]) => request<void>("/inbox/ignore", json("POST", { pdfs })),

  timetable: (slug: string, week: string) => request<Timetable>(`/semesters/${slug}/timetable?week=${week}`),
  syncTimetable: () => request<TimetableStatus>("/timetable/sync", { method: "POST" }),
  nextClass: (courseId: number) => request<ClassSession | null>(`/courses/${courseId}/next-class`),
  backupStatus: () => request<BackupStatus>("/backup"),
  recentWork: (slug: string) => request<RecentWork>(`/semesters/${slug}/recent-work`),
  exerciseInBook: (exerciseId: number) => request<BookExercise>(`/exercises/${exerciseId}/book`),
  addBookScreenshot: (exerciseId: number, file: File | Blob) => {
    const form = new FormData();
    form.append("file", file, file instanceof File ? file.name : "screenshot");
    return request<BookExercise>(`/exercises/${exerciseId}/book-screenshots`, { method: "POST", body: form });
  },
  removeBookScreenshot: (imageId: number) => request<BookExercise>(`/book-screenshots/${imageId}`, { method: "DELETE" }),
};

export const materialFileUrl = (id: number) => `/api/materials/${id}/file`;
