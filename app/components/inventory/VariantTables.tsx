"use client";

import React from "react";
import { Package, ScanBarcode, SlidersHorizontal } from "lucide-react";

/** One row of Inventory → Show Variants. */
export type VariantRow<P> = {
  key: string;
  name: string;
  price: string;
  priceNum: number; // 0 = no price is set in the chosen list
  status: { label: string; cls: string };
  imageUrl?: string | null; // this variant's own photo
  /** A package size: its own stock and barcode. A loose size has neither: it is sold from the shared loose stock. */
  pack?: { option: P; stock: string; barcode: string | null };
};

const th = "px-4 py-2.5 text-[10px] font-black uppercase tracking-wider text-[#001F73] max-md:px-3";
const td = "px-4 py-2.5 text-xs font-black text-black max-md:px-3";
const box = "overflow-hidden rounded-xl border border-[#2F6FED]/50 bg-white";

function Name<P>({ row, photos }: { row: VariantRow<P>; photos: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {row.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={row.imageUrl} alt={row.name} className="h-10 w-10 shrink-0 rounded-lg border border-black/10 bg-white object-cover" />
      ) : photos ? (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-black/10 bg-white text-black/30" aria-hidden>
          <Package className="h-4 w-4" />
        </span>
      ) : null}
      <span className="min-w-0">{row.name}</span>
    </span>
  );
}

const Status = ({ s }: { s: { label: string; cls: string } }) => (
  <span className={`inline-block whitespace-nowrap rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${s.cls}`}>{s.label}</span>
);

/** Both tables: every column starts at its heading, and the first two columns are the same width. */
const nameCol = "w-44 max-md:w-[42%]";

/** A price, or a quieter "Not configured" when the chosen list has none. */
const Price = ({ row }: { row: { price: string; priceNum: number } }) => (
  <span className={row.priceNum > 0 ? "tabular-nums" : "font-semibold text-black/65"}>{row.price}</span>
);

/** Loose sizes: size, price and status only. What is left in stock is on the product's own row. */
export function LooseSizesTable<P>({ rows, priceHeading }: { rows: VariantRow<P>[]; priceHeading: string }) {
  const photos = rows.some((r) => r.imageUrl);
  return (
    <div className={`${box} max-w-lg`}>
      <table className="w-full table-fixed border-collapse text-left">
        <thead className="border-b border-[#2F6FED]/40 bg-[#E6EEFD]">
          <tr>
            <th className={`${th} ${nameCol}`}>Loose Size</th>
            <th className={th}>{priceHeading}</th>
            <th className={`${th} w-36 max-md:w-[30%]`}>Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-black/5">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className={td}><Name row={r} photos={photos} /></td>
              <td className={td}><Price row={r} /></td>
              <td className={td}><Status s={r.status} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Package sizes: each has its own stock and barcode. A table on wide screens, one block per size on phones. */
export function PackVariantsTable<P>({
  rows,
  priceHeading,
  onAdjust,
  onBarcode,
}: {
  rows: VariantRow<P>[];
  priceHeading: string;
  onAdjust: (option: P) => void;
  onBarcode: (option: P) => void;
}) {
  const photos = rows.some((r) => r.imageUrl);
  const adjust = (r: VariantRow<P>) => (
    <button
      type="button"
      onClick={() => onAdjust(r.pack!.option)}
      title={`Adjust stock of ${r.name} only`}
      aria-label={`Adjust stock of ${r.name}`}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2F6FED]/15 text-[#001F73] hover:bg-[#2F6FED]/30 cursor-pointer max-md:h-9 max-md:w-9 max-md:justify-self-end"
    >
      <SlidersHorizontal className="h-4 w-4" />
    </button>
  );
  const barcode = (r: VariantRow<P>) => (
    <span className="flex items-center gap-2">
      <span className={`whitespace-nowrap text-xs tabular-nums ${r.pack!.barcode ? "font-bold text-black" : "font-semibold text-black/65"}`}>
        {r.pack!.barcode || "No barcode yet"}
      </span>
      <button
        type="button"
        onClick={() => onBarcode(r.pack!.option)}
        title={r.pack!.barcode ? "Barcode and labels for this pack" : "Create a barcode for this pack"}
        aria-label={r.pack!.barcode ? `Barcode and labels of ${r.name}` : `Create a barcode for ${r.name}`}
        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-black/5 px-2 text-[9px] font-black uppercase tracking-wider text-black hover:bg-black/10 cursor-pointer max-md:h-9"
      >
        <ScanBarcode className="h-3.5 w-3.5" /> {r.pack!.barcode ? "" : "Create"}
      </button>
    </span>
  );

  return (
    <div className={`${box} max-w-3xl`}>
      <table className="hidden w-full border-collapse text-left md:table">
        <thead className="border-b border-[#2F6FED]/40 bg-[#E6EEFD]">
          <tr>
            <th className={`${th} ${nameCol}`}>Package Variant</th>
            <th className={th}>Available Stock</th>
            <th className={th}>{priceHeading}</th>
            <th className={th}>Status</th>
            <th className={th}>Barcode</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-black/5">
          {rows.map((r) => (
            <tr key={r.key}>
              <td className={td}><Name row={r} photos={photos} /></td>
              <td className={td}>
                <span className="flex items-center gap-2.5 whitespace-nowrap"><span className="min-w-20">{r.pack!.stock}</span>{adjust(r)}</span>
              </td>
              <td className={`${td} whitespace-nowrap`}><Price row={r} /></td>
              <td className={td}><Status s={r.status} /></td>
              <td className={td}>{barcode(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="divide-y divide-black/10 md:hidden">
        {rows.map((r) => (
          <div key={r.key} className="space-y-2 p-3 text-xs font-black text-black">
            <div className="flex items-center justify-between gap-3">
              <Name row={r} photos={photos} />
              <Status s={r.status} />
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2">
              <div>
                <p className="text-[9px] uppercase tracking-wider text-[#001F73]">Available Stock</p>
                <p className="mt-0.5">{r.pack!.stock}</p>
              </div>
              <div className="text-right">
                <p className="text-[9px] uppercase tracking-wider text-[#001F73]">{priceHeading}</p>
                <p className="mt-0.5"><Price row={r} /></p>
              </div>
              <div>
                <p className="text-[9px] uppercase tracking-wider text-[#001F73]">Barcode</p>
                {barcode(r)}
              </div>
              {adjust(r)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
