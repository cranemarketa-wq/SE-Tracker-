// Pure financial calculations. Keep this module free of DOM and storage access.
import { CATEGORIES, DEFAULT_RATES, round2 } from './constants.js';

function calculateSession(sessionData, ratesOverride = null, fallbackRates = DEFAULT_RATES) {
      const rates = ratesOverride || sessionData.ratesSnapshot || fallbackRates;
      const counts = sessionData.counts || {};
      const catFees = {};
      let distinctCategories = 0;
      let totalCandidates = 0;
      let totalCandidateFees = 0;

      for (const cat of CATEGORIES) {
        const count = Math.max(0, Math.floor(Number(counts[cat.key]) || 0));
        const rate = Number(rates.categories?.[cat.key] ?? DEFAULT_RATES.categories[cat.key]);
        const fee = round2(count * rate);
        catFees[cat.key] = fee;
        if (count > 0) distinctCategories += 1;
        totalCandidates += count;
        totalCandidateFees += fee;
      }

      totalCandidateFees = round2(totalCandidateFees);

      const isInPerson = sessionData.type === 'in_person';
      const distanceKm = isInPerson ? Math.max(0, Number(sessionData.distanceKm) || 0) : 0;
      const returnJourneyMinutes = isInPerson ? Math.max(0, Number(sessionData.returnJourneyMinutes) || 0) : 0;

      const mileageRate = Number(rates.mileageRatePerKm ?? DEFAULT_RATES.mileageRatePerKm);
      const travelTimeRate = Number(rates.travelTimeRatePerHour ?? DEFAULT_RATES.travelTimeRatePerHour);
      const unpaidDeduction = Number(rates.unpaidDeductionMinutes ?? DEFAULT_RATES.unpaidDeductionMinutes);

      const mileageFee = isInPerson ? round2(distanceKm * mileageRate) : 0;
      const billableMinutes = isInPerson ? Math.max(0, returnJourneyMinutes - unpaidDeduction) : 0;
      const travelTimeFee = isInPerson && billableMinutes > 0
        ? Math.ceil((billableMinutes / 60) * travelTimeRate)
        : 0;
      const totalTravelFee = round2(mileageFee + travelTimeFee);
      const sessionTotal = round2(totalCandidateFees + totalTravelFee);

      return {
        distinctCategories,
        totalCandidates,
        catFees,
        totalCandidateFees,
        distanceKm,
        returnJourneyMinutes,
        mileageFee,
        billableMinutes,
        travelTimeFee,
        totalTravelFee,
        sessionTotal,
      };
    }

function computeAggregate(sessions, fallbackRates = DEFAULT_RATES) {
      const catCounts = {};
      const catFees = {};
      CATEGORIES.forEach((c) => { catCounts[c.key] = 0; catFees[c.key] = 0; });

      let inPersonCount = 0;
      let remoteCount = 0;
      let totalCandidates = 0;
      let totalCandidateFees = 0;
      let totalDistanceKm = 0;
      let totalMileageFee = 0;
      let totalJourneyMinutes = 0;
      let totalBillableMinutes = 0;
      let totalTravelTimeFee = 0;

      for (const s of sessions) {
        const calc = calculateSession(s, null, fallbackRates);
        if (s.type === 'in_person') inPersonCount++;
        else remoteCount++;

        totalCandidates += calc.totalCandidates;
        totalCandidateFees += calc.totalCandidateFees;
        totalDistanceKm += calc.distanceKm;
        totalMileageFee += calc.mileageFee;
        totalJourneyMinutes += calc.returnJourneyMinutes;
        totalBillableMinutes += calc.billableMinutes;
        totalTravelTimeFee += calc.travelTimeFee;

        for (const c of CATEGORIES) {
          catCounts[c.key] += Math.max(0, Math.floor(Number(s.counts?.[c.key]) || 0));
          catFees[c.key] = round2(catFees[c.key] + calc.catFees[c.key]);
        }
      }

      const activeCategories = CATEGORIES.filter((c) => catCounts[c.key] > 0).length;
      const totalTravelFees = round2(totalMileageFee + totalTravelTimeFee);
      const grandTotal = round2(totalCandidateFees + totalTravelFees);

      return {
        totalSessions: sessions.length,
        inPersonCount,
        remoteCount,
        totalCandidates,
        activeCategories,
        catCounts,
        catFees,
        totalCandidateFees: round2(totalCandidateFees),
        totalDistanceKm: round2(totalDistanceKm),
        totalMileageFee: round2(totalMileageFee),
        totalJourneyMinutes: round2(totalJourneyMinutes),
        totalBillableMinutes: round2(totalBillableMinutes),
        totalTravelTimeFee: round2(totalTravelTimeFee),
        totalTravelFees,
        grandTotal,
      };
    }

export { calculateSession, computeAggregate };
