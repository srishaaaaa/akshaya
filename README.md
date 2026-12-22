# Akshaya Products — POS & Billing

PWA point-of-sale for **Akshaya Products** (Gouthaman R S), 20/50, Kutty Street, Conron Smith Nagar, Purasaiwakkam, Chennai - 600086.

Garlic & onion billing by weight (kg with grams), **separate Retail and Wholesale counters** sharing one inventory, customer-wise rates, a Customers CRM per counter, advance orders, credit/outstanding, WhatsApp receipts, inventory and stock ledger, expenses, premium coupons and birthdays.

Invoices follow the Akshaya Products bill book (GSTIN, M/s., Party GST No., Particulars / Weight Kg.Gr. / Rate Per Kg. / Amount Rs.P.).

## Setup
1. `npm install`
2. Create `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
3. Run `supabase_NEW_PROJECT_SETUP.sql` once in the Supabase SQL Editor (new project).
   For an existing project run `supabase_wholesale_migration.sql` (wholesale, kg weights, customer rates) and optionally `supabase_akshaya_catalogue.sql` (shop profile + price list).
4. `npm run dev`

Theme: blue and white. Shop details are editable in Store Settings.

Retail / Wholesale: switch counters at the top of the sidebar. Bills (INV- / WS-), advances, outstanding, analytics, customers, customer rates, expenses, coupons and birthdays are kept per counter; inventory is shared.
