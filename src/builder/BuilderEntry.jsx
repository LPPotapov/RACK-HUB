// Route-entry wrapper for the native tournament builder (`?builder=1`,
// RACK HUB PLATFORM — PHASE 4B/4C). Same pattern as CanalettoDirectorEntry.jsx:
// the builder sits behind the EXISTING DirectorAuthGate (same Firebase
// sign-in, same authorized-director UID list) — no second auth system.
// PHASE 4C: the gate gets the builder's own login branding, and everything
// (login included) renders inside the `.theme-vm` palette scope.
// Lazy-loaded from App.jsx, so its Firebase dependency never reaches the
// public archive/landing/OBS routes.
import { DirectorAuthGate } from '../canaletto/DirectorAuthGate.jsx';
import TournamentBuilderApp from './TournamentBuilderApp.jsx';
import { BuilderTabGuard } from './BuilderTabGuard.jsx';
import { currentVmWorkspace } from '../firebase/vmCloudPaths.js';

export const BUILDER_LOGIN_BRAND = { title: 'RACK HUB', subtitle: 'Tournament Builder' };

const BuilderEntry = () => (
  <div className="theme-vm min-h-screen">
    <DirectorAuthGate brand={BUILDER_LOGIN_BRAND}>
      {/* PHASE 5 (H1): one editing tab per browser and VM workspace. */}
      <BuilderTabGuard ws={currentVmWorkspace()}>
        <TournamentBuilderApp />
      </BuilderTabGuard>
    </DirectorAuthGate>
  </div>
);

export default BuilderEntry;
