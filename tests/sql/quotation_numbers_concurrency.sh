#!/usr/bin/env bash
# Many counters saving quotations at the same moment never get the same QT number.
# Run against a SCRATCH database only (it commits test rows, then removes them):
#   PSQL="psql postgresql://user@host:port/db" bash tests/sql/quotation_numbers_concurrency.sh
set -euo pipefail
PSQL=${PSQL:-psql}
Q() { $PSQL -v ON_ERROR_STOP=1 -qtAX -c "$1"; }
MARK="QT-CONC-$$"
INV_BEFORE=$(Q "SELECT rnr_peek_invoice_no()")
for c in $(seq 1 8); do
  (for _ in $(seq 1 10); do
    echo "SELECT rnr_save_quotation(jsonb_build_object('customer_name','$MARK','phone','9000000000','quotation_date',CURRENT_DATE,'valid_until',CURRENT_DATE+30), '[{\"name\":\"x\",\"quantity\":1,\"rate\":10}]'::jsonb, 'c$c') IS NOT NULL;"
  done | $PSQL -v ON_ERROR_STOP=1 -qtAX >/dev/null) &
done
wait
ROWS=$(Q "SELECT count(*) FROM quotations WHERE customer_name = '$MARK'")
DISTINCT_NOS=$(Q "SELECT count(DISTINCT quotation_no) FROM quotations WHERE customer_name = '$MARK' AND quotation_no ~ '^QT-[0-9]{4}-[0-9]{5,}$'")
INV_AFTER=$(Q "SELECT rnr_peek_invoice_no()")
Q "DELETE FROM quotation_items WHERE quotation_id IN (SELECT id FROM quotations WHERE customer_name = '$MARK'); DELETE FROM quotations WHERE customer_name = '$MARK';"
echo "quotations saved: $ROWS, different numbers: $DISTINCT_NOS, next invoice: $INV_BEFORE -> $INV_AFTER"
if [ "$ROWS" = 80 ] && [ "$DISTINCT_NOS" = 80 ] && [ "$INV_BEFORE" = "$INV_AFTER" ]; then echo "ok - quotation numbers are unique and use no invoice number"; else echo "TEST FAILED"; exit 1; fi
