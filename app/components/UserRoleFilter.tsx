"use client";

import React from "react";
import { ROLE_FILTERS, type RoleFilter } from "@/lib/userRole";

/**
 * "Filter by User Role", label above the dropdown: the same field in Advance Orders, Quotations, Order
 * History, Outstanding Credits and Stock Movements.
 */
export default function UserRoleFilter({
  value,
  onChange,
}: {
  value: RoleFilter;
  onChange: (v: RoleFilter) => void;
}) {
  const options = ROLE_FILTERS.map(([key, label]) => (
    <option key={key} value={key}>{label}</option>
  ));
  const hint = "Who created the record. Older records without a saved login appear under All only.";
  return (
    <label className="block" title={hint}>
      <span className="block whitespace-nowrap text-[9px] font-black uppercase tracking-wider text-black mb-1.5">Filter by User Role</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as RoleFilter)}
        className="w-full bg-white border border-black/10 rounded-xl px-3 py-2.5 text-xs font-bold focus:outline-none focus:border-[#2F6FED] cursor-pointer"
      >
        {options}
      </select>
    </label>
  );
}
