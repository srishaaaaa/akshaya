#!/usr/bin/env bash
# TEST 12 - two counters selling the same loose stock at the same moment.
# Run against a SCRATCH database only (it commits test rows, then removes them):
#   PSQL="psql postgresql://user@host:port/db" bash tests/sql/concurrency_test.sh
# Stock is 1 kg; each counter tries to sell 700 g at once. Exactly one must
# succeed, the other must get INSUFFICIENT_STOCK, and stock must end at 300 g.
set -euo pipefail
PSQL=${PSQL:-psql}
Q() { $PSQL -v ON_ERROR_STOP=1 -qtAX -c "$1"; }

PID=$(Q "INSERT INTO products (name, item_type) VALUES ('Concurrency Test Powder', 'product') RETURNING id" | head -1)
Q "SELECT 1 FROM rnr_save_stock_items('$PID', '[{\"sell_type\":\"LOOSE\",\"unit\":\"g\",\"opening_qty\":1000000,\"selling_price\":1}]'::jsonb, 'test')" >/dev/null
ITEM=$(Q "SELECT id FROM product_stock_items WHERE product_id = '$PID'")

sell() {
  $PSQL -qtAX -c "
    BEGIN;
    SELECT pg_sleep(0.2);
    SELECT rnr_record_sale(
      '{\"invoice_no\":\"CONC-$1\",\"customer_name\":\"T\",\"status\":\"COMPLETED\"}'::jsonb,
      '[{\"stock_item_id\":\"$ITEM\",\"sell_type\":\"LOOSE\",\"name\":\"x\",\"quantity\":700,\"unit\":\"g\",\"base_price\":1}]'::jsonb,
      'counter-$1') IS NOT NULL;
    SELECT pg_sleep(0.5);
    COMMIT;" 2>&1 || true
}

sell A > /tmp/conc_A.txt &
sell B > /tmp/conc_B.txt &
wait

STOCK=$(Q "SELECT stock_qty::numeric FROM product_stock_items WHERE id = '$ITEM'")
OK=$(grep -c '^t$' /tmp/conc_A.txt /tmp/conc_B.txt | awk -F: '{s+=$2} END {print s}')
REFUSED=$(grep -l 'INSUFFICIENT_STOCK' /tmp/conc_A.txt /tmp/conc_B.txt | wc -l)

# Clean up the test rows (logs, lines, bills, option, product).
Q "DELETE FROM loose_sale_tracking WHERE stock_item_id = '$ITEM';
   DELETE FROM inventory_logs WHERE stock_item_id = '$ITEM';
   DELETE FROM order_items WHERE stock_item_id = '$ITEM';
   DELETE FROM orders WHERE invoice_no IN ('CONC-A', 'CONC-B');
   DELETE FROM product_stock_items WHERE id = '$ITEM';
   DELETE FROM products WHERE id = '$PID';"

echo "sales committed: $OK, refused: $REFUSED, stock left: $STOCK mg"
if [ "$OK" = "1" ] && [ "$REFUSED" = "1" ] && [ "$STOCK" = "300000.000" ]; then
  echo "ok - TEST 12: concurrent sales cannot oversell"
else
  echo "TEST FAILED: concurrent sales"; exit 1
fi
