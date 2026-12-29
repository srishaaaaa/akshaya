import { normalizeUserRole } from "@/lib/userRole";

const STYLE: Record<string, string> = {
  admin: "bg-[#002A9A] text-white",
  staff: "bg-[#E6EEFD] text-[#002A9A]",
  sales: "bg-amber-50 text-amber-800",
};

/** "By Admin" / "By Staff" / "By Sales": the login that made the bill, advance, credit or quotation. */
export default function CreatedByBadge({ role, className = "" }: { role: unknown; className?: string }) {
  const r = normalizeUserRole(role);
  if (!r) return null;
  return (
    <span
      title={`Made by the ${r} login`}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider whitespace-nowrap ${STYLE[r]} ${className}`}
    >
      By {r === "admin" ? "Admin" : r === "staff" ? "Staff" : "Sales"}
    </span>
  );
}
