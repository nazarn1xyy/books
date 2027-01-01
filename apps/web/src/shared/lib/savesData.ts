/** The reader asked the browser to save traffic: nothing is downloaded ahead. */
export const savesData = (): boolean =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
