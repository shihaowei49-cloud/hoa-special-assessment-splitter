import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateAssessment, assessLateFee, quoteAssessmentPayment } from '../src/index.js';

const units = [
  { id: '1A', interestPercent: '12.5', squareFeet: 1000 },
  { id: '1B', interestPercent: '37.5', squareFeet: 1250 },
  { id: '2A', interestPercent: 50, squareFeet: 1750 },
];

test('equal allocation reconciles project budget, reserves, and owner collections', () => {
  const result = allocateAssessment({ budgetCents: 100_001, reserveCents: 10_001, units });
  assert.equal(result.netAssessmentCents, 90_000);
  assert.deepEqual(result.units.map((unit) => [unit.id, unit.grossCents, unit.reserveOffsetCents, unit.assessmentCents]), [
    ['1A', 33_334, 3_334, 30_000],
    ['1B', 33_334, 3_334, 30_000],
    ['2A', 33_333, 3_333, 30_000],
  ]);
});

test('percentage interest and square footage each use exact decimal weights', () => {
  const budgetCents = 10_001;
  for (const [method, expected] of [
    ['percentage-interest', [1250, 3750, 5001]],
    ['square-footage', [2500, 3125, 4376]],
  ]) {
    const result = allocateAssessment({ budgetCents, method, units });
    assert.deepEqual(result.units.map((unit) => unit.grossCents), expected);
  }
  const fractional = allocateAssessment({
    budgetCents: 7,
    method: 'square-footage',
    units: [{ id: 'x', squareFeet: '1.001' }, { id: 'y', squareFeet: 0.999 }],
  });
  assert.deepEqual(fractional.units.map((unit) => unit.grossCents), [4, 3]);
});

test('reserve offsets stay within gross cents even when most units get zero', () => {
  const budgetCents = 2;
  for (const reserveCents of [0, 1, 2]) {
    const result = allocateAssessment({ budgetCents, reserveCents, units });
    assert.equal(result.units.reduce((total, unit) => total + unit.reserveOffsetCents, 0), reserveCents);
    assert.ok(result.units.every((unit) => unit.assessmentCents >= 0));
  }
  const zero = allocateAssessment({ budgetCents: 0, units, paymentPlan: { months: 2 } });
  assert.deepEqual(zero.units.map((unit) => unit.paymentPlan.installments.totalCents), [0, 0, 0]);
});

test('very large safe cents still distribute exactly', () => {
  const budgetCents = Number.MAX_SAFE_INTEGER;
  const { units: allocated } = allocateAssessment({ budgetCents, units, method: 'percentage-interest' });
  assert.equal(allocated.reduce((total, unit) => total + unit.grossCents, 0), budgetCents);
});

test('discount and interest-free installments both quote the net assessment', () => {
  const result = allocateAssessment({
    budgetCents: 1_201,
    reserveCents: 200,
    units: [{ id: 'A' }],
    paymentPlan: { months: 3, discountBps: 500 },
  });
  const { lumpSum, installments } = result.units[0].paymentPlan;
  assert.deepEqual(lumpSum, { discountCents: 50, dueCents: 951 });
  assert.deepEqual(installments.schedule.map((row) => row.paymentCents), [334, 334, 333]);
  assert.equal(installments.totalCents, 1001);
  assert.equal(installments.schedule.at(-1).balanceCents, 0);
});

test('interest accrues on opening balance and final payment reconciles principal', () => {
  const { installments } = quoteAssessmentPayment(100_000, { months: 3, annualRateBps: 1200 });
  assert.deepEqual(installments.schedule.map((row) => row.interestCents), [1000, 670, 337]);
  assert.deepEqual(installments.schedule.map((row) => row.paymentCents), [34_003, 34_003, 34_001]);
  assert.equal(installments.totalInterestCents, 2007);
  assert.equal(installments.totalCents, 102_007);
  assert.equal(installments.schedule.at(-1).balanceCents, 0);
  assert.deepEqual(quoteAssessmentPayment(1, { months: 3, annualRateBps: 1000 })
    .installments.schedule.map((row) => row.paymentCents), [1, 0, 0]);
});

test('late fee starts the day after the grace period and honors the cap', () => {
  const policy = { graceDays: 5, flatFeeCents: 150, rateBps: 250, capCents: 300 };
  assert.equal(assessLateFee({ daysLate: 5, overdueCents: 10_000 }, policy), 0);
  assert.equal(assessLateFee({ daysLate: 6, overdueCents: 10_000 }, policy), 300);
  assert.equal(assessLateFee({ daysLate: 6, overdueCents: 100 }, policy), 153);
  assert.equal(assessLateFee({ daysLate: 20, overdueCents: 0 }, policy), 0);
  assert.equal(assessLateFee({ daysLate: 1, overdueCents: 100 }), 0);
});

test('invalid rules, IDs, amounts and decimal weights fail explicitly', () => {
  const input = { budgetCents: 100, units };
  assert.throws(() => allocateAssessment({ ...input, reserveCents: 101 }), /reserveCents/);
  assert.throws(() => allocateAssessment({ ...input, budgetCents: 0.1 }), /budgetCents/);
  assert.throws(() => allocateAssessment({ ...input, method: 'random' }), /method/);
  assert.throws(() => allocateAssessment({ ...input, units: [] }), /units/);
  assert.throws(() => allocateAssessment({ ...input, units: [{ id: 'A' }, { id: 'A' }] }), /unique/);
  assert.throws(() => allocateAssessment({ ...input, method: 'percentage-interest', units: units.slice(1) }), /100/);
  assert.throws(() => allocateAssessment({
    ...input, method: 'square-footage', units: [{ id: 'x', squareFeet: '0.0000001' }],
  }), /decimal/);
  assert.throws(() => quoteAssessmentPayment(100, { months: 0 }), /months/);
  assert.throws(() => quoteAssessmentPayment(100, { months: 1, discountBps: 10_001 }), /discountBps/);
  assert.throws(() => quoteAssessmentPayment(Number.MAX_SAFE_INTEGER, { months: 1, annualRateBps: 1000 }), /safe integer/);
  assert.throws(() => assessLateFee({ overdueCents: 100, daysLate: -1 }), /daysLate/);
});
