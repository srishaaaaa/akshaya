import { BRAND_EN } from "@/lib/brand";

/** The one footer used on every screen: a thin divider, then copyright, credit and brand mark. */
export default function AppFooter({ className = "" }: { className?: string }) {
  return (
    <footer className={`mt-auto w-full pt-6 pb-3 ${className}`}>
      <div className="flex flex-col items-center gap-2 border-t border-black/10 pt-5 text-[10px] font-bold uppercase tracking-wider text-black sm:flex-row sm:justify-between">
        <p>© 2026 All rights reserved. {BRAND_EN}.</p>
        <p>
          Powered by{" "}
          <a
            href="https://www.cenexasystems.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="font-black text-[#1D4ED8] hover:underline"
          >
            Cenexa Systems
          </a>{" "}
          @2026
        </p>
        <p className="flex items-center gap-1.5 font-black italic text-black/50">
          <span className="h-1.5 w-1.5 rounded-full bg-[#1D4ED8]" />
          {BRAND_EN}
        </p>
      </div>
    </footer>
  );
}
