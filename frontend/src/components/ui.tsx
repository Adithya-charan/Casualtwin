import clsx from "clsx";
import { AlertTriangle, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export function Panel({ title, action, children, className, glass }: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  glass?: boolean;
}) {
  return (
    <section
      className={clsx(
        "rounded-panel border border-border",
        glass ? "bg-surface/80 backdrop-blur-md" : "bg-surface",
        className,
      )}
    >
      {(title || action) && (
        <header className="flex min-h-9 items-center justify-between gap-2 border-b border-border px-3">
          <h3 className="text-2xs font-medium uppercase tracking-[0.08em] text-muted">{title}</h3>
          {action}
        </header>
      )}
      <div className="p-3">{children}</div>
    </section>
  );
}

type Variant = "primary" | "secondary" | "danger" | "ghost";

export function Button({ variant = "secondary", className, children, loading, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  loading?: boolean;
}) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={clsx(
        "inline-flex h-8 items-center justify-center gap-2 rounded-panel px-3 text-sm font-medium transition-colors duration-150 ease-ct",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        "disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-accent text-white hover:brightness-110",
        variant === "secondary" && "border border-border bg-surface2 text-text hover:border-muted/60",
        variant === "danger" && "bg-danger text-white hover:brightness-110",
        variant === "ghost" && "text-muted hover:bg-surface2 hover:text-text",
        className,
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Chip({ children, tone = "muted", title, className }: {
  children: ReactNode;
  tone?: "muted" | "cause" | "symptom" | "target" | "success" | "warning" | "danger" | "predicted";
  title?: string;
  className?: string;
}) {
  const tones: Record<string, string> = {
    muted: "border-border text-muted",
    cause: "border-cause/40 text-cause bg-cause/10",
    symptom: "border-symptom/40 text-symptom bg-symptom/10",
    target: "border-target/40 text-target bg-target/10",
    success: "border-success/40 text-success bg-success/10",
    warning: "border-warning/40 text-warning bg-warning/10",
    danger: "border-danger/40 text-danger bg-danger/10",
    predicted: "border-predicted/50 text-predicted bg-predicted/10 border-dashed",
  };
  return (
    <span title={title} className={clsx("inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs", tones[tone], className)}>
      {children}
    </span>
  );
}

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={clsx("animate-pulse rounded-panel bg-surface2", className)} aria-hidden />
);

export function EmptyState({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <div className="text-muted">{icon ?? <Inbox className="h-6 w-6" aria-hidden />}</div>
      <p className="text-sm font-medium">{title}</p>
      {hint && <p className="max-w-sm text-xs text-muted">{hint}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <AlertTriangle className="h-6 w-6 text-danger" aria-hidden />
      <p className="text-sm font-medium">Something went wrong</p>
      <p className="max-w-sm text-xs text-muted">{message}</p>
      {onRetry && (
        <Button onClick={onRetry}>
          <RefreshCw className="h-4 w-4" aria-hidden /> Retry
        </Button>
      )}
    </div>
  );
}

export const Mono = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={clsx("font-mono tabular-nums", className)}>{children}</span>
);

/** Variable chip: human label, code name on hover. */
export const VarChip = ({ v, label, tone, onClick }: { v: string; label: string; tone?: "cause" | "symptom" | "muted"; onClick?: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    title={v}
    className={clsx(
      "rounded border px-1.5 py-0.5 text-2xs transition-colors hover:bg-surface2",
      tone === "cause" ? "border-cause/40 text-cause" : tone === "symptom" ? "border-symptom/40 text-symptom" : "border-border text-muted",
    )}
  >
    {label}
  </button>
);
