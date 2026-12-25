const test = require('node:test');
const assert = require('node:assert/strict');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');
const reports = require('../lib/reports');

const mixedItems = [
  { id: 1, sku: 'R1', name: 'Rice', hsn: '1006', price: 100, qty: 2 },
  { id: 2, sku: 'B1', name: 'Butter', hsn: '0405', price: 100, qty: 1 },
  { id: 3, sku: 'T1', name: 'Tea', hsn: '0902', price: 200, qty: 1 }
];

test('checkout applies SAVE10 to each line before calculating GST', () => {
  const totals = pricing.computeTotals(mixedItems, 'SAVE10');
  assert.equal(totals.subtotal, 500);
  assert.equal(totals.discount, 50);
  assert.deepEqual(totals.lines.map(line => line.tax), [9, 10.8, 32.4]);
  assert.equal(totals.tax, 52.2);
  assert.equal(totals.total, 502.2);
});

test('an 18% invoice without a coupon keeps its printable row and splits odd paise', () => {
  const item = { ...mixedItems[2], price: 100.05 };
  const bill = invoice.computeInvoiceFigures({ items: [item] });
  assert.deepEqual(bill, {
    subtotal: 100.05, discount: 0, tax: 18.01, cgst: 9.01, sgst: 9, total: 118.06,
    rows: [{
      name: 'Tea', sku: 'T1', hsn: '0902', qty: 1, price: 100.05,
      gstPercent: 18, line: 100.05, lineTax: 18.01
    }]
  });
});

for (const coupon of ['', 'SAVE10', 'FLAT50']) {
  test(`mixed GST rates agree with checkout for ${coupon || 'no coupon'}`, () => {
    const order = { id: 42, items: mixedItems, coupon };
    const expected = pricing.computeTotals(order.items, coupon);
    const bill = invoice.computeInvoiceFigures(order);
    for (const key of ['subtotal', 'discount', 'tax', 'cgst', 'sgst', 'total']) {
      assert.equal(bill[key], expected[key], key);
    }
    assert.deepEqual(bill.rows.map(row => row.gstPercent), [5, 12, 18]);
    assert.deepEqual(bill.rows.map(row => row.line), [200, 100, 200]);
    assert.deepEqual(bill.rows.map(row => row.lineTax), coupon ? [9, 10.8, 32.4] : [10, 12, 36]);
    const html = invoice.render({ ...order, total: expected.total });
    assert.ok(html.includes('₹' + expected.total.toFixed(2)));
    assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
  });
}

test('SAVE10 caps the discount at ₹150 before GST', () => {
  const items = [{ ...mixedItems[0], qty: 20 }];
  const bill = invoice.computeInvoiceFigures({ items, coupon: 'SAVE10' });
  assert.equal(bill.discount, 150);
  assert.equal(bill.tax, 92.5);
  assert.equal(bill.total, 1942.5);
});

test('below-minimum and inactive coupons do not reduce the invoice', () => {
  const tea = mixedItems[2];
  assert.equal(invoice.computeInvoiceFigures({ items: [tea], coupon: 'FLAT50' }).discount, 0);
  const items = [{ ...tea, qty: 5 }];
  assert.equal(invoice.computeInvoiceFigures({ items, coupon: 'DIWALI20' }).discount, 0);
});

test('reconciliation flags genuine differences and excludes cancelled orders', () => {
  const order = { id: 1, items: mixedItems, tax: 58, total: 558 };
  const wrongTotal = { ...order, id: 2, total: 558.01 };
  const wrongTax = { ...order, id: 3, tax: 57.99 };
  const cancelled = { ...wrongTotal, id: 4, status: 'cancelled' };
  const report = reports.getGstReconciliation({ orders: [order, wrongTotal, wrongTax, cancelled] });
  assert.deepEqual(report.rows.map(row => [row.orderId, row.matched]), [
    [1, true], [2, false], [3, false]
  ]);
  assert.equal(report.mismatchCount, 2);
  assert.match(invoice.render(wrongTotal), /Accountant Reconciliation Notice/);
});
