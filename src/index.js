/*
MIT License

Copyright (c) 2026 shihaowei49-cloud contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.
*/

const BPS = 10_000n;
const MONTHLY_BPS = BPS * 12n;
const DECIMAL_SCALE = 1_000_000n;
const METHODS = new Set(['equal', 'percentage-interest', 'square-footage']);

function integer(value, name, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a safe integer between ${min} and ${max}`);
  }
  return value;
}

function cents(value, name) {
  return integer(Number(value), name);
}

function weight(value, name) {
  const parts = /^(\d+)(?:\.(\d{1,6}))?$/.exec(
    typeof value === 'number' || typeof value === 'string' ? String(value) : '',
  );
  if (!parts) throw new RangeError(`${name} must be a positive decimal with up to 6 fractional places`);
  const scaled = BigInt(parts[1]) * DECIMAL_SCALE + BigInt((parts[2] ?? '').padEnd(6, '0'));
  if (scaled === 0n) throw new RangeError(`${name} must be positive`);
  return scaled;
}

function roundRate(base, rate, denominator = BPS) {
  return (base * rate + denominator / 2n) / denominator;
}

function apportion(total, weights) {
  if (total === 0n) return weights.map(() => 0n);
  const denominator = weights.reduce((sum, value) => sum + value, 0n);
  let undistributed = total;
  const portions = weights.map((unitWeight, index) => {
    const numerator = total * unitWeight;
    const share = numerator / denominator;
    undistributed -= share;
    return { index, share, remainder: numerator % denominator };
  });
  const result = portions.map(({ share }) => share);
  if (undistributed > 0n) {
    portions.sort((a, b) => {
      if (a.remainder === b.remainder) return a.index - b.index;
      return a.remainder > b.remainder ? -1 : 1;
    });
    for (let i = 0; i < Number(undistributed); i++) result[portions[i].index] += 1n;
  }
  return result;
}

function paymentTerms({ months, annualRateBps = 0, discountBps = 0 }) {
  return {
    months: integer(months, 'months', 1, 600),
    annualRate: BigInt(integer(annualRateBps, 'annualRateBps', 0, Number(BPS))),
    discountRate: BigInt(integer(discountBps, 'discountBps', 0, Number(BPS))),
  };
}

function levelPayment(principal, months, annualRate) {
  const term = BigInt(months);
  let lower = (principal + term - 1n) / term;
  let upper = lower + roundRate(principal, annualRate, MONTHLY_BPS);

  // Find the smallest level payment that retires the balance with cent-rounded interest.
  while (lower < upper) {
    const payment = (lower + upper) / 2n;
    let balance = principal;
    for (let month = 0; month < months && balance > 0n; month++) {
      const interest = roundRate(balance, annualRate, MONTHLY_BPS);
      if (interest >= payment) break;
      balance += interest - payment;
    }
    if (balance <= 0n) upper = payment;
    else lower = payment + 1n;
  }
  return lower;
}

function quote(principal, { months, annualRate, discountRate }) {
  const discount = roundRate(principal, discountRate);
  const level = annualRate === 0n ? 0n : levelPayment(principal, months, annualRate);
  const evenPayment = principal / BigInt(months);
  const extraMonths = Number(principal % BigInt(months));
  let balance = principal;
  let totalInterest = 0n;

  const schedule = Array.from({ length: months }, (_, index) => {
    const interest = roundRate(balance, annualRate, MONTHLY_BPS);
    const due = balance + interest;
    const installment = annualRate === 0n ? evenPayment + BigInt(index < extraMonths) : level;
    const payment = installment < due ? installment : due;
    const principalPaid = payment - interest;
    balance -= principalPaid;
    totalInterest += interest;
    return {
      month: index + 1,
      paymentCents: cents(payment, 'paymentCents'),
      principalCents: cents(principalPaid, 'principalCents'),
      interestCents: cents(interest, 'interestCents'),
      balanceCents: cents(balance, 'balanceCents'),
    };
  });

  return {
    lumpSum: {
      discountCents: cents(discount, 'discountCents'),
      dueCents: cents(principal - discount, 'lumpSum.dueCents'),
    },
    installments: {
      schedule,
      totalInterestCents: cents(totalInterest, 'totalInterestCents'),
      totalCents: cents(principal + totalInterest, 'installments.totalCents'),
    },
  };
}

/** Split the gross project budget, then assign the reserve credit against gross cents. */
export function allocateAssessment({ budgetCents, reserveCents = 0, method = 'equal', units, paymentPlan }) {
  const budget = BigInt(integer(budgetCents, 'budgetCents'));
  const reserve = BigInt(integer(reserveCents, 'reserveCents', 0, budgetCents));
  if (!METHODS.has(method)) throw new RangeError('Unknown allocation method');
  if (!Array.isArray(units) || units.length === 0) throw new TypeError('units must be a nonempty array');
  const terms = paymentPlan === undefined ? null : paymentTerms(paymentPlan);
  const ids = new Set();
  const weights = Array.from(units, (unit) => {
    if (typeof unit?.id !== 'string' || !unit.id.trim() || ids.has(unit.id)) {
      throw new TypeError('Unit IDs must be nonempty and unique');
    }
    ids.add(unit.id);
    if (method === 'percentage-interest') return weight(unit.interestPercent, 'interestPercent');
    if (method === 'square-footage') return weight(unit.squareFeet, 'squareFeet');
    return 1n;
  });
  if (method === 'percentage-interest' && weights.reduce((sum, value) => sum + value, 0n) !== 100n * DECIMAL_SCALE) {
    throw new RangeError('interestPercent weights must sum to exactly 100');
  }

  const gross = apportion(budget, weights);
  const offsets = apportion(reserve, gross);
  return {
    method,
    budgetCents,
    reserveCents,
    netAssessmentCents: Number(budget - reserve),
    units: units.map(({ id }, index) => {
      const net = gross[index] - offsets[index];
      const row = {
        id,
        grossCents: Number(gross[index]),
        reserveOffsetCents: Number(offsets[index]),
        assessmentCents: Number(net),
      };
      if (terms) row.paymentPlan = quote(net, terms);
      return row;
    }),
  };
}

/** Compare an upfront discount with a monthly plan for an already-allocated balance. */
export function quoteAssessmentPayment(assessmentCents, options) {
  return quote(BigInt(integer(assessmentCents, 'assessmentCents')), paymentTerms(options));
}

/** Calculate one late fee using the supplied overdue balance and elapsed days. */
export function assessLateFee({ daysLate, overdueCents }, policy = {}) {
  const { graceDays = 0, flatFeeCents = 0, rateBps = 0, capCents } = policy;
  const elapsed = integer(daysLate, 'daysLate');
  const overdue = BigInt(integer(overdueCents, 'overdueCents'));
  const grace = integer(graceDays, 'graceDays');
  const flat = BigInt(integer(flatFeeCents, 'flatFeeCents'));
  const rate = BigInt(integer(rateBps, 'rateBps', 0, Number(BPS)));
  const cap = capCents === undefined ? null : BigInt(integer(capCents, 'capCents'));
  if (elapsed <= grace || overdue === 0n) return 0;
  const fee = flat + roundRate(overdue, rate);
  return cents(cap !== null && fee > cap ? cap : fee, 'late fee');
}
