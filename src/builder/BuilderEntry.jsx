// Route-entry wrapper for the native tournament builder (`?builder=1`,
// RACK HUB PLATFORM — PHASE 4B). Same pattern as CanalettoDirectorEntry.jsx:
// the builder sits behind the EXISTING DirectorAuthGate (same Firebase
// sign-in, same authorized-director UID list) — no second auth system.
// Lazy-loaded from App.jsx, so its Firebase dependency never reaches the
// public archive/landing/OBS routes.
import { DirectorAuthGate } from '../canaletto/DirectorAuthGate.jsx';
import TournamentBuilderApp from './TournamentBuilderApp.jsx';

const BuilderEntry = () => (
  <DirectorAuthGate>
    <TournamentBuilderApp />
  </DirectorAuthGate>
);

export default BuilderEntry;
