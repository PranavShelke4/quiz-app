import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** A question's options with the correct one(s) and the participant's pick marked, plus the explanation if given. */
export function AnswerReview({
  options,
  correctOptionIds,
  selectedOptionIds,
  explanation,
}: {
  options: { id: string; text: string }[];
  correctOptionIds: readonly string[];
  selectedOptionIds: readonly string[];
  explanation?: string;
}) {
  const correctTexts = options.filter((o) => correctOptionIds.includes(o.id)).map((o) => `${o.id}. ${o.text}`);
  return (
    <>
      <ul className="grid gap-2.5">
        {options.map((o) => {
          const isCorrect = correctOptionIds.includes(o.id);
          const isMine = selectedOptionIds.includes(o.id);
          return (
            <li
              key={o.id}
              className={cn(
                "flex items-center gap-3 rounded-xl border px-4 py-3",
                isCorrect && "border-success/40 bg-success-soft",
                isMine && !isCorrect && "border-danger/40 bg-danger-soft",
              )}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-card text-sm font-semibold">{o.id}</span>
              <span className="flex-1 text-sm">{o.text}</span>
              {isCorrect && (
                <span className="flex items-center gap-1 text-xs font-medium text-success">
                  <Check className="size-3.5" aria-hidden /> Correct answer
                </span>
              )}
              {isMine && <span className="text-xs font-medium text-muted-foreground">Your answer</span>}
            </li>
          );
        })}
      </ul>
      <div className="rounded-xl bg-muted p-4 text-sm">
        <p className="font-medium">
          {correctTexts.length > 1 ? "Correct answers: " : "Correct answer: "}
          {correctTexts.join(", ")}
        </p>
        {explanation && (
          <p className="mt-2 whitespace-pre-line text-muted-foreground">
            <span className="font-medium text-foreground">Why: </span>
            {explanation}
          </p>
        )}
      </div>
    </>
  );
}
