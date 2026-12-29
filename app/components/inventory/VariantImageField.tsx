"use client";

import React, { useRef, useState } from "react";
import { ImagePlus, Loader2, RefreshCw, X } from "lucide-react";
import { IMAGE_ACCEPT, uploadProductImage, validateImageFile } from "@/lib/productImages";

/**
 * Photo of one variant (a package size or one loose quantity): upload, preview, replace, remove.
 * The picture is made small (5 KB target) and goes to Storage straight away; only its link is kept in the form until Save.
 * A failed upload leaves the form (and the photo it had) exactly as it was.
 */
export default function VariantImageField({
  value,
  onChange,
  onError,
  label,
  disabled,
}: {
  value: string | null | undefined;
  onChange: (url: string | null) => void;
  onError: (message: string | null) => void;
  label: string; // "100 g Packet" / "200 g": used for screen readers and tooltips
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const pick = () => {
    if (busy || disabled) return;
    inputRef.current?.click();
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // picking the same file again still fires
    if (!file) return;
    const problem = validateImageFile(file);
    if (problem) {
      onError(problem);
      return;
    }
    onError(null);
    setBusy(true);
    try {
      const { url, notice } = await uploadProductImage(file);
      onChange(url);
      if (notice) onError(notice);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Upload failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const iconBtn =
    "flex h-[17px] w-[17px] items-center justify-center rounded-md border transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="flex w-[58px] shrink-0 items-center gap-1">
      <input ref={inputRef} type="file" accept={IMAGE_ACCEPT} className="hidden" onChange={onFile} aria-hidden tabIndex={-1} />
      {busy ? (
        <div
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2F6FED]/60 bg-[#E6EEFD]"
          role="status"
          aria-label={`Uploading image for ${label}`}
          title="Uploading…"
        >
          <Loader2 className="h-4 w-4 animate-spin text-[#002A9A]" />
        </div>
      ) : value ? (
        <>
          <button
            type="button"
            onClick={pick}
            disabled={disabled}
            title={`Replace image for ${label}`}
            aria-label={`Image for ${label}. Click to replace.`}
            className="h-9 w-9 overflow-hidden rounded-lg border border-black/15 bg-white cursor-pointer disabled:cursor-not-allowed"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={value} alt={label} className="h-full w-full object-cover" />
          </button>
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={pick}
              disabled={disabled}
              title="Replace image"
              aria-label={`Replace image for ${label}`}
              className={`${iconBtn} border-[#2F6FED]/60 bg-white text-[#002A9A] hover:bg-[#E6EEFD]`}
            >
              <RefreshCw className="h-2.5 w-2.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                onError(null);
                onChange(null);
              }}
              disabled={disabled}
              title="Remove image"
              aria-label={`Remove image for ${label}`}
              className={`${iconBtn} border-[#FECACA] bg-white text-[#DC2626] hover:bg-[#FEE2E2]`}
            >
              <X className="h-2.5 w-2.5" />
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={pick}
          disabled={disabled}
          title={`Upload image for ${label} (JPG, PNG or WEBP, up to 5 MB)`}
          aria-label={`Upload image for ${label}`}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-dashed border-[#2F6FED] bg-white text-[#002A9A] hover:bg-[#E6EEFD] transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
