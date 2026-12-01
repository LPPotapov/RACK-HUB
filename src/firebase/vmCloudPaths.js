// RTDB workspace selection for the VM website / Tournament Builder
// (RACK HUB PLATFORM — PHASE 5). Pure — no Firebase import.
//
//   production -> /rackhub/vm2026       (the real VM 2026 data)
//   test       -> /rackhub/vm2026Test   (rehearsals, synthetic tournaments)
//
// Selection (closed mapping — no URL value is ever used as a raw path):
//   1. explicit `?workspace=production` or `?workspace=test` wins;
//   2. otherwise the public VM hosts (vm.bc-joes.de, rack-hub-vm.*) use
//      production;
//   3. every other host (localhost, LAN IPs, rack-hub-canaletto.web.app)
//      uses TEST — local development can never publish production VM
//      results by accident.
//
// The Canaletto namespaces (/events/...) are never referenced here.

import { isVmPublicHostname } from '../canaletto/publicDomain.js';

export const VM_WORKSPACES = Object.freeze({
  production: Object.freeze({ id: 'production', key: 'vm2026', path: 'rackhub/vm2026', label: 'Production', isTest: false }),
  test: Object.freeze({ id: 'test', key: 'vm2026Test', path: 'rackhub/vm2026Test', label: 'TEST workspace', isTest: true })
});

export const resolveVmWorkspace = ({ hostname, search }) => {
  const explicit = new URLSearchParams(search ?? '').get('workspace');
  if (explicit === 'production' || explicit === 'test') return VM_WORKSPACES[explicit];
  return isVmPublicHostname(hostname) ? VM_WORKSPACES.production : VM_WORKSPACES.test;
};

export const currentVmWorkspace = () => (typeof window === 'undefined'
  ? VM_WORKSPACES.test
  : resolveVmWorkspace({ hostname: window.location.hostname, search: window.location.search }));

export const workspacePaths = (ws) => ({
  root: ws.path,
  revision: `${ws.path}/revision`,
  privateState: `${ws.path}/privateState`,
  publicTournament: `${ws.path}/publicTournament`,
  publicSeries: `${ws.path}/publicSeries`
});

// Browser-cache separation: the production workspace keeps the builder's
// existing localStorage key (existing local data is preserved as-is); the
// test workspace uses its own key. The cloud link record is per workspace.
export const builderStorageKeyFor = (ws, baseKey) => (ws.isTest ? `${baseKey}:${ws.key}` : baseKey);
export const cloudLinkStorageKeyFor = (ws) => `rackhub.vmcloud.link.v1:${ws.key}`;

// Public page links for a workspace (the test workspace carries its
// selector explicitly so a shared test link never shows production data).
export const publicPageUrl = (ws, view, origin) => {
  const params = new URLSearchParams();
  const onVmHost = (() => {
    try { return isVmPublicHostname(new URL(origin).hostname); } catch { return false; }
  })();
  if (!onVmHost) params.set('vm', '1');
  params.set('view', view);
  if (ws.isTest || !onVmHost) params.set('workspace', ws.id);
  return `${origin}/?${params.toString()}`;
};
