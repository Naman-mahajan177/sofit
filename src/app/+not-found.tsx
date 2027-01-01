import { Redirect } from 'expo-router';

/** The app has one screen, so any other address leads there. */
export default function NotFound() {
  return <Redirect href="/" />;
}
