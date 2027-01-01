import assert from 'node:assert/strict';
import { calculateSession, computeAggregate } from '../js/calculations.js';
import { DEFAULT_RATES, clone } from '../js/constants.js';

const rates = clone(DEFAULT_RATES);

const inPerson = {
  id: 'test-in-person',
  type: 'in_person',
  counts: { starters: 2, b2_first: 1 },
  distanceKm: 20,
  returnJourneyMinutes: 90,
  ratesSnapshot: rates,
};

const remote = {
  id: 'test-remote',
  type: 'remote',
  counts: { c1_advanced: 2 },
  distanceKm: 0,
  returnJourneyMinutes: 0,
  ratesSnapshot: rates,
};

const inPersonResult = calculateSession(inPerson);
assert.equal(inPersonResult.totalCandidates, 3);
assert.equal(inPersonResult.totalCandidateFees, 180);
assert.equal(inPersonResult.mileageFee, 100);
assert.equal(inPersonResult.billableMinutes, 30);
assert.equal(inPersonResult.travelTimeFee, 50);
assert.equal(inPersonResult.sessionTotal, 330);

const remoteResult = calculateSession(remote);
assert.equal(remoteResult.totalCandidateFees, 220);
assert.equal(remoteResult.mileageFee, 0);
assert.equal(remoteResult.travelTimeFee, 0);
assert.equal(remoteResult.sessionTotal, 220);

const aggregate = computeAggregate([inPerson, remote]);
assert.equal(aggregate.totalSessions, 2);
assert.equal(aggregate.totalCandidates, 5);
assert.equal(aggregate.grandTotal, 550);

// Historical rates snapshot must take precedence over current rates.
const changedRates = clone(rates);
changedRates.categories.starters = 999;
assert.equal(calculateSession(inPerson, null, changedRates).sessionTotal, 330);

console.log('All calculation tests passed.');
