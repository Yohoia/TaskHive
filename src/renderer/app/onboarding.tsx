// Original route 1485 only redirects; SetupProvider owns the actual wizard.
import { Redirect } from 'expo-router';
export default function OnboardingPage() { return <Redirect href="/?setup=1" />; }
