let holds = 0;

/** Work a reload would lose (a file being picked or imported, an export). Call the result when it is over. */
export function holdUpdates(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (!released) holds -= 1;
    released = true;
  };
}

export const updatesHeld = (): boolean => holds > 0;
