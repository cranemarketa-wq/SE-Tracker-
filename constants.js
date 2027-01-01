// Shared application constants and small pure helpers.

const CATEGORIES = [
      { key: 'starters', label: 'Starters' },
      { key: 'movers', label: 'Movers' },
      { key: 'flyers', label: 'Flyers' },
      { key: 'a2_key', label: 'A2 Key' },
      { key: 'b1_preliminary', label: 'B1 Preliminary' },
      { key: 'b2_first', label: 'B2 First' },
      { key: 'c1_advanced', label: 'C1 Advanced' },
      { key: 'c2_proficiency', label: 'C2 Proficiency' },
    ];

    const DEFAULT_RATES = {
      categories: {
        starters: 40,
        movers: 50,
        flyers: 60,
        a2_key: 80,
        b1_preliminary: 90,
        b2_first: 100,
        c1_advanced: 110,
        c2_proficiency: 120,
      },
      mileageRatePerKm: 5,
      travelTimeRatePerHour: 100,
      unpaidDeductionMinutes: 60,
    };

// Deep clone helper
    const clone = (obj) => JSON.parse(JSON.stringify(obj));

    // Round to 2 decimal places safely
    const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export { CATEGORIES, DEFAULT_RATES, clone, round2 };
