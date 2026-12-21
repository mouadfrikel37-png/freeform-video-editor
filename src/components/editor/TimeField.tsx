import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { formatTime, parseTime } from "@/editor/time";
import { cn } from "@/lib/utils";

/** Timecode entry. Commits on Enter or blur; anything that is not a time is flagged and left for the user to fix. */
export function TimeField({ value, onChange, id, className, label, allowInvalid }: { value: number | null; onChange: (t: number | null) => void; id?: string; className?: string; label?: string; allowInvalid?: boolean }) {
  const [text, setText] = useState(value === null ? "" : formatTime(value, true));
  const [bad, setBad] = useState(false);
  const focused = useRef(false);
  useEffect(() => {
    // While the user is typing, their text is left alone.
    if (value !== null && !focused.current) {
      setText(formatTime(value, true));
      setBad(false);
    }
  }, [value]);
  const commit = () => {
    const t = parseTime(text);
    setBad(t === null);
    if (t !== null || allowInvalid) onChange(t);
    if (t !== null) setText(formatTime(t, true));
  };
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={bad}
      value={text}
      inputMode="decimal"
      placeholder="MM:SS"
      onChange={(e) => {
        setText(e.target.value);
        if (allowInvalid) onChange(parseTime(e.target.value));
      }}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        commit();
      }}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      className={cn("timecode h-8", bad && "border-destructive", className)}
    />
  );
}
