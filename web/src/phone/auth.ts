import { call } from './bridge';

export class AuthRequiredError extends Error {
  constructor(message = 'Google sign-in required') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

/** The phone holds the sign-in. A sync says so if it has ended. */
export const isSignedIn = async () => true;
export const signOut = () => call('signOut');
