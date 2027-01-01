// Saves and loads Examiner Tracker data on this device.
// This keeps data in the browser; it does not sync between devices.

const STORAGE_KEY = "examinerTrackerData";

export function loadData() {
  try {
    const savedData = localStorage.getItem(STORAGE_KEY);

    if (!savedData) {
      return {
        sessions: [],
        rates: {
          inPerson: 0,
          remote: 0,
          mileage: 0
        }
      };
    }

    const data = JSON.parse(savedData);

    return {
      sessions: Array.isArray(data.sessions) ? data.sessions : [],
      rates: data.rates && typeof data.rates === "object"
        ? data.rates
        : {
            inPerson: 0,
            remote: 0,
            mileage: 0
          }
    };
  } catch (error) {
    console.error("Could not load saved data:", error);

    return {
      sessions: [],
      rates: {
        inPerson: 0,
        remote: 0,
        mileage: 0
      }
    };
  }
}

export function saveData(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch (error) {
    console.error("Could not save data:", error);
    return false;
  }
}
