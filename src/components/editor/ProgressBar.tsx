import { cn } from "@/lib/utils";

/** value 0..1 shows measured progress; null shows an indeterminate bar. Never fed estimated values. */
export function ProgressBar({ value, className, label }: { value: number | null; className?: string; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} {...(value === null ? {} : { "aria-valuenow": Math.round(value * 100) })} className={cn("relative h-1.5 overflow-hidden rounded-full bg-muted", className)}>
      {value === null ? <div className="absolute inset-y-0 w-2/5 rounded-full bg-primary motion-safe:animate-[indeterminate_1.2s_linear_infinite]" /> : <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />}
    </div>
  );
}
