#!/usr/bin/env bash
# Many counters saving normal bills, advance orders and credit bills at the same moment: every one
# gets its own INV number, in one unbroken run.
# Run against a SCRATCH database only (it commits test rows, then removes them):
#   PSQL="psql postgresql://user@host:port/db" bash tests/sql/invoice_numbers_concurrency.sh
set -euo pipefail
PSQL=${PSQL:-psql}
Q() { $PSQL -v ON_ERROR_STOP=1 -qtAX -c "$1"; }
MARK="INV-CONC-$$"
ITEMS='[{"name":"x","quantity":1,"price":10}]'
BASE="'customer_name','$MARK','phone','9000000000','total',10,'invoice_no','AUTO'"
FIRST=$(Q "SELECT split_part(rnr_peek_invoice_no(), '-', 3)::int")
for c in $(seq 1 9); do
  (for n in $(seq 1 10); do
    REF="$MARK-$c-$n"
    case $((c % 3)) in
      0) echo "SELECT rnr_record_sale(jsonb_build_object($BASE,'client_ref','$REF','status','COMPLETED'), '$ITEMS'::jsonb, 'c') IS NOT NULL;" ;;
      1) echo "SELECT rnr_save_advance_order(jsonb_build_object($BASE,'client_ref','$REF','amount_paid',4,'created_at',now()), '$ITEMS'::jsonb, '{}', 'c') IS NOT NULL;" ;;
      2) echo "SELECT rnr_record_sale(jsonb_build_object($BASE,'client_ref','$REF','status','PENDING','is_credit',true,'payment_mode','CREDIT','credit_status','outstanding'), '$ITEMS'::jsonb, 'c') IS NOT NULL;" ;;
    esac
  done | $PSQL -v ON_ERROR_STOP=1 -qtAX >/dev/null) &
done
wait
read -r ROWS NOS LO HI < <(Q "SELECT count(*) || ' ' || count(DISTINCT invoice_no) || ' ' || min(split_part(invoice_no,'-',3)::int) || ' ' || max(split_part(invoice_no,'-',3)::int) FROM orders WHERE customer_name = '$MARK' AND invoice_no ~ '^INV-[0-9]{4}-[0-9]+$'")
ADV=$(Q "SELECT count(*) FROM advance_orders a JOIN orders o ON o.invoice_no = a.deposit_id WHERE a.customer_name = '$MARK'")
Q "DELETE FROM advance_orders WHERE customer_name = '$MARK'; DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE customer_name = '$MARK'); DELETE FROM orders WHERE customer_name = '$MARK';"
echo "saved: $ROWS, different numbers: $NOS, from $LO to $HI (expected $FIRST to $((FIRST + 89))), advance records: $ADV"
if [ "$ROWS" = 90 ] && [ "$NOS" = 90 ] && [ "$LO" = "$FIRST" ] && [ "$HI" = $((FIRST + 89)) ] && [ "$ADV" = 30 ]; then echo "ok - one unbroken sequence, no number used twice"; else echo "TEST FAILED"; exit 1; fi
