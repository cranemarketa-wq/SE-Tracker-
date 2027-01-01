// Examiner Tracker calculation engine.
// This file contains calculations only—no page or storage code.

export const DEFAULT_RATES = {
  inPerson: {
    examFee: 0,
    travelRatePerMile: 0,
    mileageLimit: 0,
  },
  remote: {
    examFee: 0,
  },
};

/**
 * Calculate one session using the rates saved with it.
 * `ratesUsed` is a snapshot, so later rate changes won't alter old sessions.
 *
 * Expected session fields:
 * {
 *   type: "inPerson" | "remote",
 *   candidateCount: number,
 *   miles: number,
 *   ratesUsed: { examFee: number, travelRatePerMile?: number, mileageLimit?: number }
 * }
 */
export function calculateSession(session) {
  if (!session || !session.ratesUsed) {
    throw new Error("This session is missing its saved rates.");
  }

  const candidateCount = Math.max(0, Number(session.candidateCount) || 0);
  const examFee = Math.max(0, Number(session.ratesUsed.examFee) || 0);

  let mileageFee = 0;

  if (session.type === "inPerson") {
    const miles = Math.max(0, Number(session.miles) || 0);
    const mileageLimit = Math.max(
      0,
      Number(session.ratesUsed.mileageLimit) || 0
    );
    const chargeableMiles = Math.max(0, miles - mileageLimit);
    const travelRate = Math.max(
      0,
      Number(session.ratesUsed.travelRatePerMile) || 0
    );

    mileageFee = chargeableMiles * travelRate;
  }

  const sessionFee = candidateCount * examFee;
  const total = sessionFee + mileageFee;

  return {
    candidateCount,
    miles: Math.max(0, Number(session.miles) || 0),
    examFee,
    sessionFee,
    mileageFee,
    total,
  };
}

/**
 * Make a rates snapshot for a new session.
 * Pass the current rate settings and the session type.
 */
export function snapshotRates(currentRates, type) {
  if (!currentRates || !currentRates[type]) {
    throw new Error(`No rates found for session type: ${type}`);
  }

  return { ...currentRates[type] };
}

/** Add up the totals for a list of sessions. */
export function calculateTotal(sessions = []) {
  return sessions.reduce((sum, session) => {
    return sum + calculateSession(session).total;
  }, 0);
}
