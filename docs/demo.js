import { allocateAssessment, assessLateFee } from './lib.js';

const byId = (id) => document.getElementById(id);
const form = byId('inputs');
const picker = byId('unit');
const dollars = new Intl.NumberFormat('en-US');
let current;

function scaledHundred(value, label) {
  const parts = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!parts) throw new Error(`${label} needs a nonnegative number with up to two decimal places`);
  const result = Number(BigInt(parts[1]) * 100n + BigInt((parts[2] ?? '').padEnd(2, '0')));
  if (!Number.isSafeInteger(result)) throw new Error(`${label} is too large`);
  return result;
}

function money(cents) {
  const amount = BigInt(cents);
  return `$${dollars.format(amount / 100n)}.${String(amount % 100n).padStart(2, '0')}`;
}

function tableRow(label, values) {
  const row = document.createElement('tr');
  const heading = document.createElement('th');
  heading.scope = 'row';
  heading.textContent = label;
  row.append(heading);
  for (const value of values) {
    const cell = document.createElement('td');
    cell.textContent = value;
    row.append(cell);
  }
  return row;
}

function readUnits(text) {
  return text.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
    const [id, interestPercent, squareFeet, ...extra] = line.split('|').map((part) => part.trim());
    if (extra.length) throw new Error(`Too many fields on unit row ${index + 1}`);
    return { id, interestPercent, squareFeet };
  });
}

function drawSchedule() {
  const { units, fees, daysLate } = current;
  const index = picker.selectedIndex;
  const unit = units[index];
  if (!unit) return;
  const { schedule, totalInterestCents } = unit.paymentPlan.installments;
  byId('schedule-caption').textContent = `Unit ${unit.id} · Total interest ${money(totalInterestCents)}`;
  const days = daysLate === 1 ? 'day' : 'days';
  byId('fee-summary').textContent = `Fee on the unpaid first installment at ${daysLate} ${days} past due: ${money(fees[index])}.`;
  byId('installments').replaceChildren(...schedule.map((row) => tableRow(row.month, [
    money(row.paymentCents), money(row.principalCents), money(row.interestCents), money(row.balanceCents),
  ])));
}

function calculate() {
  const data = new FormData(form);
  const scaled = (key, label) => scaledHundred(data.get(key), label);
  try {
    const result = allocateAssessment({
      budgetCents: scaled('budget', 'Project budget'),
      reserveCents: scaled('reserve', 'Reserve offset'),
      method: data.get('method'),
      units: readUnits(data.get('units')),
      paymentPlan: {
        months: Number(data.get('months')),
        annualRateBps: scaled('annual', 'Annual interest'),
        discountBps: scaled('discount', 'Upfront discount'),
      },
    });
    const daysLate = Number(data.get('elapsed'));
    const policy = {
      graceDays: Number(data.get('grace')),
      flatFeeCents: scaled('flat', 'Flat fee'),
      rateBps: scaled('lateRate', 'Late fee rate'),
      capCents: data.get('cap').trim() === '' ? undefined : scaled('cap', 'Fee cap'),
    };
    const fees = result.units.map((unit) => assessLateFee({
      daysLate, overdueCents: unit.paymentPlan.installments.schedule[0].paymentCents,
    }, policy));
    const selected = picker.value;
    current = { units: result.units, fees, daysLate };

    byId('gross-total').textContent = money(result.budgetCents);
    byId('reserve-total').textContent = money(result.reserveCents);
    byId('net-total').textContent = money(result.netAssessmentCents);
    const rows = document.createDocumentFragment();
    const options = document.createDocumentFragment();
    for (const unit of result.units) {
      const { lumpSum, installments } = unit.paymentPlan;
      rows.append(tableRow(unit.id, [
        money(unit.grossCents), money(unit.reserveOffsetCents), money(unit.assessmentCents),
        money(lumpSum.dueCents), money(installments.totalCents),
      ]));
      const option = document.createElement('option');
      option.value = unit.id;
      option.textContent = unit.id;
      options.append(option);
    }
    byId('allocations').replaceChildren(rows);
    picker.replaceChildren(options);
    const selectedIndex = result.units.findIndex(({ id }) => id === selected);
    picker.selectedIndex = Math.max(0, selectedIndex);
    drawSchedule();
    byId('results').hidden = false;
    byId('error').textContent = '';
  } catch (error) {
    byId('results').hidden = true;
    byId('error').textContent = error.message;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  calculate();
});
picker.addEventListener('change', drawSchedule);
calculate();
