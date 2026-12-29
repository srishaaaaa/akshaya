import { normalizeUserRole } from "@/lib/userRole";

const STYLE: Record<string, string> = {
  admin: "bg-[#002A9A] text-white",
  staff: "bg-[#E6EEFD] text-[#002A9A]",
  sales: "bg-amber-50 text-amber-800",
  unknown: "bg-black/5 text-black/45",
};

/**
 * "By Admin" / "By Staff" / "By Sales": the login that made the bill, advance, credit or quotation.
 * Bills saved before this was recorded show "By —".
 */
export default function CreatedByBadge({ role, className = "" }: { role: unknown; className?: string }) {
  const r = normalizeUserRole(role);
  const label = r === "admin" ? "Admin" : r === "staff" ? "Staff" : r === "sales" ? "Sales" : "—";
  return (
    <span
      title={r ? `Made by the ${r} login` : "Not recorded: made before the app saved who billed it"}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider whitespace-nowrap ${STYLE[r || "unknown"]} ${className}`}
    >
      By {label}
    </span>
  );
}
