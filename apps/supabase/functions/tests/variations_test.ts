import { assert, assertEquals, assertFalse } from '@std/assert';

import {
  canTransition,
  contractSum,
  currentAmount,
  currentStep,
  normaliseSteps,
  stepState,
  transitionPairs,
  VO_CONTRACT_STATUSES,
  voCompletionExtensions,
  type VoAmounts,
} from '../_shared/contracts/variations.ts';

Deno.test('VO transitions: the main line, forward skips and branches are allowed', () => {
  assert(canTransition('identified', 'instructed'));
  assert(canTransition('instructed', 'quotation_submitted'));
  assert(canTransition('quotation_submitted', 'valuation_issued'));
  assert(canTransition('valuation_issued', 'agreed'));
  assert(canTransition('instructed', 'valuation_issued'), 'no quotation required');
  assert(canTransition('valuation_issued', 'disputed'));
  assert(canTransition('disputed', 'agreed'));
  assert(canTransition('disputed', 'valuation_issued'), 're-valued after an objection');
  assert(canTransition('unconfirmed', 'instructed'));
  assert(canTransition('quotation_submitted', 'withdrawn'));
});

Deno.test('VO transitions: backwards, out of final states and skipping confirmation are rejected', () => {
  assertFalse(canTransition('agreed', 'disputed'));
  assertFalse(canTransition('agreed', 'instructed'));
  assertFalse(canTransition('valuation_issued', 'quotation_submitted'));
  assertFalse(canTransition('withdrawn', 'identified'));
  assertFalse(canTransition('rejected', 'agreed'));
  assertFalse(canTransition('unconfirmed', 'agreed'), 'an oral instruction must be confirmed first');
  assertFalse(canTransition('unconfirmed', 'valuation_issued'));
  assertFalse(canTransition('identified', 'unconfirmed'));
  for (const s of VO_CONTRACT_STATUSES) assertFalse(canTransition(s, s), `${s} -> ${s}`);
});

Deno.test('VO transitions: the pair list has every allowed move once (mirrored in SQL)', () => {
  const pairs = transitionPairs();
  assertEquals(new Set(pairs.map((p) => p.join('>'))).size, pairs.length);
  assertEquals(pairs.length, 29);
});

Deno.test('steps: put in order, unknown dropped, agreed always last', () => {
  assertEquals(normaliseSteps(['agreed', 'quotation_submitted']), ['quotation_submitted', 'agreed']);
  assertEquals(normaliseSteps(['valuation_issued', 'instructed', 'valuation_issued']), ['instructed', 'valuation_issued', 'agreed']);
  assertEquals(normaliseSteps([]), ['agreed']);
});

Deno.test('the current step is the next applicable step after the status', () => {
  const all = normaliseSteps(['instructed', 'quotation_submitted', 'valuation_issued']);
  assertEquals(currentStep('identified', all), 'instructed');
  assertEquals(currentStep('unconfirmed', all), 'instructed');
  assertEquals(currentStep('instructed', all), 'quotation_submitted');
  assertEquals(currentStep('valuation_issued', all), 'agreed');
  assertEquals(currentStep('identified', ['valuation_issued', 'agreed']), 'valuation_issued', 'skipped steps are passed over');
  assertEquals(currentStep('disputed', all), 'agreed', 'a disputed VO can only still be agreed');
  for (const s of ['agreed', 'rejected', 'withdrawn'] as const) assertEquals(currentStep(s, all), null, `${s} is final`);
});

Deno.test('step states on the progress line', () => {
  const steps = normaliseSteps(['quotation_submitted', 'valuation_issued']);
  assertEquals(stepState('instructed', 'quotation_submitted', steps, false), 'skipped');
  assertEquals(stepState('quotation_submitted', 'quotation_submitted', steps, true), 'done');
  assertEquals(stepState('valuation_issued', 'quotation_submitted', steps, false), 'current');
  assertEquals(stepState('agreed', 'quotation_submitted', steps, false), 'upcoming');
  assertEquals(stepState('agreed', 'agreed', steps, true), 'done');
  // Off the main line, approvals tell how far it got.
  assertEquals(stepState('quotation_submitted', 'rejected', steps, true), 'done');
  assertEquals(stepState('valuation_issued', 'rejected', steps, false), 'stopped');
  assertEquals(stepState('valuation_issued', 'disputed', steps, false), 'stopped');
  assertEquals(stepState('agreed', 'disputed', steps, false), 'current');
});

const vo = (status: VoAmounts['status'], amounts: Partial<VoAmounts> = {}): VoAmounts => ({
  status,
  claimed: null,
  assessed: null,
  agreed: null,
  isOmission: false,
  ...amounts,
});

Deno.test('revised contract sum: additions minus omissions, pending and disputed kept apart', () => {
  const sum = contractSum(1_000_000, [
    vo('agreed', { claimed: 60_000, assessed: 55_000, agreed: 50_000.1 }),
    vo('agreed', { agreed: 20_000.2, isOmission: true }),
    vo('agreed', { agreed: 0 }), // time-only variation
    vo('valuation_issued', { claimed: 12_000, assessed: 10_000 }), // assessed beats claimed
    vo('quotation_submitted', { claimed: 8_000 }),
    vo('instructed', { claimed: 3_000, isOmission: true }),
    vo('instructed'), // unpriced
    vo('disputed', { claimed: 40_000, assessed: 30_000 }),
    vo('withdrawn', { claimed: 99_999 }),
    vo('rejected', { claimed: 99_999 }),
  ]);
  assertEquals(sum.agreed, 29_999.9);
  assertEquals(sum.revised, 1_029_999.9);
  assertEquals(sum.pending, 15_000);
  assertEquals(sum.revisedInclPending, 1_044_999.9);
  assertEquals(sum.disputed, 30_000);
  assertEquals(sum.unpriced, 1);
  assertEquals(sum.count, 10);
});

Deno.test('contract sum without a confirmed original: totals still add up, revised is null', () => {
  const sum = contractSum(null, [vo('agreed', { agreed: 100 })]);
  assertEquals(sum.agreed, 100);
  assertEquals(sum.revised, null);
  assertEquals(sum.revisedInclPending, null);
});

Deno.test('current amount: agreed if agreed, else assessed, else claimed; omissions negative', () => {
  assertEquals(currentAmount(vo('agreed', { claimed: 5, assessed: 4, agreed: 3 })), 3);
  assertEquals(currentAmount(vo('valuation_issued', { claimed: 5, assessed: 4 })), 4);
  assertEquals(currentAmount(vo('quotation_submitted', { claimed: 5, isOmission: true })), -5);
  assertEquals(currentAmount(vo('identified')), null);
});

Deno.test('agreed VO time extends completion unless an EOT decision carries it', () => {
  const ext = voCompletionExtensions([
    { number: 3, status: 'agreed', timeImpactDaysAgreed: 10, eotEventId: null },
    { number: 4, status: 'agreed', timeImpactDaysAgreed: 7, eotEventId: 'e-eot' },
    { number: 5, status: 'valuation_issued', timeImpactDaysAgreed: 5, eotEventId: null },
    { number: 6, status: 'agreed', timeImpactDaysAgreed: 0, eotEventId: null },
  ]);
  assertEquals(ext, [{ days: 10, label: 'VO-3' }]);
});
