# Akshaya Products — POS & Billing

PWA point-of-sale for **Akshaya Products** (Gouthaman R S), 20/50, Kutty Street, Conron Smith Nagar, Purasaiwakkam, Chennai - 600086.

One billing panel for garlic and small onion, sold by weight in kg and grams. It includes:
- Item-level GST (HSN, CGST / SGST per rate)
- Quotations (QT-2026-XXXXX)
- Bills, advances and credit bills numbered INV-2026-XXXXX (random code, year changes automatically)
- Customer-wise special rates and a Customers CRM
- Inventory with selling options and a stock ledger
- Expenses, premium coupons and anniversary offers

Every order, advance, credit bill and quotation shows who made it (Admin / Staff / Sales).

Invoices follow the Akshaya Products bill book: GSTIN, M/s., Party GST No., and columns Particulars / Weight Kg.Gr. / Rate Per Kg. / Amount Rs.P. Thermal slips print text only, with no logo.

## Setup
1. `npm install`
2. Create `.env.local` with:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `ADMIN_PASSCODE`
   - `STAFF_PASSCODE`
3. Run these in the Supabase SQL Editor, in order:
   1. `supabase_NEW_PROJECT_SETUP.sql` (schema and server functions; safe to run again)
   2. `supabase_migrations/2026-12-29_customer_rates.sql` (customer-wise rates and anniversary date)
   3. `supabase_akshaya_catalogue.sql` (garlic & onion price list)
   4. `supabase_migrations/2026-12-29_random_invoice_numbers.sql` (INV-2026-XXXXX / QT-2026-XXXXX numbering)
   5. `supabase_migrations/2026-12-30_loose_variants.sql` (several named loose variants per product, e.g. Big / Medium / Small)
   6. `supabase_migrations/2026-12-30_reduce_egress.sql` (bills download only what changed; photos limited to 1 MB images, no PDFs or other files stored)
   7. `supabase_migrations/2026-12-30_quotation_to_advance.sql` (a quotation turned into an advance order is marked Converted)
4. `npm run dev`

Theme: blue and white. Shop details are editable in Store Settings.
