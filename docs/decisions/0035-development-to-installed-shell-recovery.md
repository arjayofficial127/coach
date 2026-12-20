# ADR 0035: Preserve the setup when moving from development to the installed shell

Status: Accepted for the Coach Notes launcher repair
Date: 2026-10-31

## Context

The Vite shell and installed `lattice://app` shell use the same persistent shell partition but
different localStorage origins. Installing a shortcut did not transfer the desktop names, tab
assignments, and settings. Running both builds concurrently also left one process unable to own
the persistent storage databases. Linux Chromium singleton checks can treat an executable with a
different name as a stale lock owner.

## Decision

- Before the normal Linux single-instance handshake, detect a live lock owned by a differently
  named executable. Ask for that build to be closed normally instead of stealing or deleting its lock.
  Same-build shortcut clicks still use Electron's normal second-instance forwarding.
- Before the first installed shell loads, read only known Coach keys from the fixed legacy Vite
  origins in the shell partition. Serve an inert, network-free document locally for this operation;
  do not load a development server or give the migration window a preload or IPC authority.
- If an installed workspace already exists, preserve it. Otherwise copy recognized settings once,
  backing up source and destination shell settings privately under the existing user-data directory.
  Keep the source untouched. Preserve existing destination keys and roll back additions on a write
  error. Mark completion only after all additions succeed.
- Keep website identity in the existing persistent website partition. Do not export, rewrite, or
  log website credentials. Site expiry and revocation can still require normal sign-in.

## Verification

Unit coverage checks source/destination selection, bounded recognized keys, destination protection,
and live/stale/different-build lock handling. A separate real-Electron fixture verifies legacy desk
and tab recovery, original storage preservation, private backup creation, cookie and website storage
retention, and a second cold launch that does not overwrite the installed workspace.
