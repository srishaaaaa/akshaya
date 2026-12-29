import React from "react";

/** A figure on the Analytics page: the same box, sizes and spacing for every number. */
export function StatCard({
  id,
  label,
  value,
  note,
  color = "#002A9A",
  tinted = false,
  Icon,
  className = "",
  children,
}: {
  id?: string;
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  color?: string;
  /** Border and figure in the card's colour, for the split-up figures. */
  tinted?: boolean;
  Icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-card={id}
      className={`flex min-w-0 flex-col rounded-2xl border border-black/10 bg-white p-3.5 shadow-sm transition-shadow hover:shadow-md sm:p-4 ${className}`}
      style={tinted ? { borderColor: `${color}4D` } : undefined}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <span className="text-[10px] font-bold uppercase leading-snug tracking-wider text-black">{label}</span>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ backgroundColor: `${color}1A` }}>
          <Icon className="h-3.5 w-3.5" style={{ color }} />
        </span>
      </div>
      <div
        className={`font-black tabular-nums text-black ${
          typeof value === "string" && !value.startsWith("₹") && value.length > 14 ? "line-clamp-2 text-sm leading-snug sm:text-[15px]" : "truncate text-lg sm:text-xl"
        }`}
        style={tinted ? { color } : undefined}
        title={typeof value === "string" ? value : undefined}
      >
        {value}
      </div>
      {note && <div className="mt-1 text-[10px] font-semibold leading-snug text-black/75">{note}</div>}
      {children}
    </div>
  );
}

/** A titled group of figures or charts. */
export function StatSection({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="mb-7" aria-label={title}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <h3 className="text-sm font-black tracking-tight text-black">{title}</h3>
        {sub && <p className="text-[11px] font-semibold text-black/65">{sub}</p>}
      </div>
      {children}
    </section>
  );
}
