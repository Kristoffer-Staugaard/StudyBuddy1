// "Are you sure?" as StudyBuddy's own dialog instead of the browser's window.confirm, which
// some embedded browsers (like the Claude app's browser pane) answer "no" without showing.
//   const confirm = useConfirm();
//   if (await confirm("Delete this photo?", { action: "Delete" })) …

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

interface Options {
  action?: string; // the confirming button's label, e.g. "Delete"
  danger?: boolean; // red, for deleting
}
type Confirm = (message: string, options?: Options) => Promise<boolean>;

// Outside the provider (tests), fall back to the browser's.
const ConfirmContext = createContext<Confirm>(async (message) => window.confirm(message));

export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<{ message: string; options: Options; resolve: (yes: boolean) => void } | null>(null);
  const confirm = useCallback<Confirm>(
    (message, options = {}) => new Promise((resolve) => setAsked({ message, options, resolve })),
    [],
  );
  const answer = (yes: boolean) => {
    asked?.resolve(yes);
    setAsked(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {asked && <Dialog message={asked.message} options={asked.options} onAnswer={answer} />}
    </ConfirmContext.Provider>
  );
}

function Dialog({ message, options, onAnswer }: { message: string; options: Options; onAnswer: (yes: boolean) => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  const answer = useRef(onAnswer);
  answer.current = onAnswer;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    yes.current?.focus(); // Enter confirms, as in the browser's own dialog
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        answer.current(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      before?.focus?.(); // back where you were
    };
  }, []);

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={() => onAnswer(false)}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={message}
        onMouseDown={(e) => e.stopPropagation()}
        className="animate-pop-in w-full max-w-sm space-y-4 rounded-xl bg-white p-5 shadow-xl dark:bg-zinc-900"
      >
        <p className="text-sm">{message}</p>
        <div className="flex justify-end gap-2">
          <button onClick={() => onAnswer(false)} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            ref={yes}
            onClick={() => onAnswer(true)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium text-white ${
              options.danger ? "bg-rose-600 hover:bg-rose-700" : "bg-zinc-900 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
            }`}
          >
            {options.action ?? "OK"}
          </button>
        </div>
      </div>
    </div>
  );
}
