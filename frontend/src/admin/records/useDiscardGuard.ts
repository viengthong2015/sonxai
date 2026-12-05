/**
 * Unsaved-changes guard for the record forms: closing (Cancel, ✕, Escape, a click outside) asks
 * before throwing away what was typed, and leaving or reloading the page warns while there are
 * unsaved changes.
 */
import { useCallback, useEffect, useRef } from 'react';
import { useConfirm } from '../components/ui';
import { useAT } from '../i18n';
import type { Values } from './api';

/** The values that actually hold something, in a stable order (an emptied field counts as empty). */
const filled = (v: Values) =>
  JSON.stringify(
    Object.entries(v)
      .filter(([, x]) => x !== '' && x !== null && x !== undefined && !(Array.isArray(x) && x.length === 0))
      .sort(([a], [b]) => a.localeCompare(b)),
  );

export const valuesChanged = (now: Values, before: Values) => filled(now) !== filled(before);

/**
 * Returns a close function that asks first when `dirty`. It never changes identity, so it can be
 * passed to <Modal onClose> without re-running the modal's focus effect on every keystroke.
 */
export function useDiscardGuard(dirty: boolean, onClose: () => void) {
  const at = useAT();
  const confirm = useConfirm();
  const latest = useRef({ dirty, onClose, at, confirm, asking: false });
  Object.assign(latest.current, { dirty, onClose, at, confirm });

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  return useCallback(async () => {
    const s = latest.current;
    // Escape inside the question also reaches the form's modal underneath: ignore it there.
    if (s.asking) return;
    if (s.dirty) {
      s.asking = true;
      try {
        const ok = await s.confirm({
          title: s.at('Discard your changes?'),
          message: s.at('What you typed here is not saved yet.'),
          confirmLabel: s.at('Discard'),
          danger: true,
        });
        if (!ok) return;
      } finally {
        s.asking = false;
      }
    }
    s.onClose();
  }, []);
}
