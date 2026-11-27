# HOA Special Assessment Splitter

Allocate an HOA or condo special assessment in integer cents, credit project reserves, and compare a lump sum with a monthly payment plan. Zero-dependency ESM for Node.js 20+ and browsers with native ES modules and BigInt.

## Quick start

```js
import { allocateAssessment, assessLateFee } from './src/index.js';

const result = allocateAssessment({
  budgetCents: 100_001,
  reserveCents: 10_001,
  method: 'percentage-interest',
  units: [
    { id: '1A', interestPercent: '12.5', squareFeet: 1000 },
    { id: '1B', interestPercent: '37.5', squareFeet: 1250 },
    { id: '2A', interestPercent: '50', squareFeet: 1750 },
  ],
  paymentPlan: { months: 12, annualRateBps: 600, discountBps: 500 },
});

console.log(result.netAssessmentCents); // 90000
console.log(result.units.map((unit) => unit.assessmentCents)); // [11250, 33750, 45000]
console.log(assessLateFee(
  { daysLate: 6, overdueCents: 10_000 },
  { graceDays: 5, flatFeeCents: 500, rateBps: 200, capCents: 1000 },
)); // 700
```

## Allocation

`allocateAssessment({ budgetCents, reserveCents, method, units, paymentPlan })` returns the project totals and unit rows in input order. Omit `reserveCents` to use zero. Units require unique, nonempty string IDs.

| Method | Weight per unit |
| --- | --- |
| `equal` (default) | One |
| `percentage-interest` | `interestPercent`, the unit's undivided common-element share expressed as a percentage. Shares must sum to exactly 100. |
| `square-footage` | `squareFeet` |

Weighted methods accept positive numbers or plain decimal strings with up to six fractional digits. Use strings when a weight has more significant digits than a JavaScript number can represent. Each amount in cents must be a nonnegative safe integer. Reserve funding can range from zero to the project budget.

The engine first apportions the budget using largest remainder with input order breaking ties. It then apportions the reserve offset in proportion to the gross cents assigned to each unit. This keeps each reserve offset within that unit's gross charge. The sums of `grossCents`, `reserveOffsetCents`, and `assessmentCents` reconcile to `budgetCents`, `reserveCents`, and `netAssessmentCents`, respectively. Each unit's `grossCents` equals its `reserveOffsetCents + assessmentCents`.

## Payment terms

Pass `paymentPlan` to attach quotes to every unit, or call `quoteAssessmentPayment(assessmentCents, { months, annualRateBps, discountBps })` on one net balance. Use 1–600 months and integer basis points from 0 to 10,000. For example, 600 basis points means 6%. Both rates default to zero.

- `lumpSum` contains the upfront discount and amount due. The discount applies to the net assessment and rounds half up.
- `installments` contains `totalCents`, `totalInterestCents`, and a `schedule` with month, payment, principal, interest, and remaining balance. At zero interest, the schedule spreads principal evenly, with extra cents in the earliest months.
- With interest, the nominal annual rate is divided by twelve and applied to the opening balance each month. Interest rounds half up each month. The engine finds the smallest whole-cent level payment that clears the balance within the term. The payoff payment is limited to the balance plus that month's interest. Months after payoff show zero. Output above the safe-integer limit raises an error.
- `assessLateFee({ daysLate, overdueCents }, { graceDays, flatFeeCents, rateBps, capCents })` quotes a single fee. Once `daysLate > graceDays` and the balance is positive, the fee is the flat amount plus a half-up percentage of the overdue cents, limited by the optional cap. The caller supplies elapsed days and the overdue balance.

## Test and run the demo

```sh
node --test
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open `http://127.0.0.1:8000/` to use the local demo. For GitHub Pages, select the repository branch and `/docs` as the publishing source. The demo loads its local `docs/lib.js` module. After editing the engine, run `cp src/index.js docs/lib.js` and `cmp src/index.js docs/lib.js` from the repository root.

[GitHub Pages demo](https://shihaowei49-cloud.github.io/hoa-special-assessment-splitter/) · [HOA Special Assessment Calculator](https://hoaspecial.shihaoeth.site/?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_6) · [CAM Reconciliation Calculator](https://camrecon.shihaoeth.site/?utm_source=github_oss&utm_medium=repo_pages&utm_campaign=quality_wave_6)

Released under the [MIT License](./LICENSE).
