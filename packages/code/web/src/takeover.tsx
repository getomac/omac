// omac — what takes the cockpit's place once signed in: a phone just linked says so first (#2096), then the guided first
// start of a fresh install (#1887).
import { FirstStart, useFirstStartShown } from './FirstStart.tsx';
import { PhoneWelcome, usePhoneScreen, usePhoneWelcome } from './PhoneWelcome.tsx';

export function useTaken(signedIn: boolean): boolean | null {
  const phone = usePhoneWelcome(signedIn);
  const first = useFirstStartShown(signedIn);
  return phone === false ? first : phone;
}

export const Taken = () => (usePhoneScreen() ? <PhoneWelcome /> : <FirstStart />);
