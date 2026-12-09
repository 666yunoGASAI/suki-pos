import { clock, plural } from '../lib/format';
import { usePos, useTick } from '../state/PosContext';

/** Always-visible, plain-language status of the outbox. */
export default function SyncChip() {
  const { sync, online, syncNow, ready } = usePos();
  const now = useTick(1000);
  if (!ready) return null;

  const waiting = plural(sync.pending, 'record');
  let tone: 'ok' | 'busy' | 'warn' | 'off' = 'ok';
  let text: string;
  let retry = false;

  if (!online || sync.state === 'offline') {
    tone = 'off';
    text = sync.pending ? `Offline · ${waiting} waiting to send` : 'Offline · everything was sent';
  } else if (sync.state === 'syncing') {
    tone = 'busy';
    text = `Sending ${waiting}…`;
  } else if (sync.state === 'retrying') {
    tone = 'warn';
    const secs = Math.max(0, Math.ceil(((sync.nextRetryAt ?? now) - now) / 1000));
    text = `${sync.lastError ?? 'Couldn’t send'} · ${waiting} waiting · retrying in ${secs} s`;
    retry = true;
  } else if (sync.pending > 0) {
    tone = 'busy';
    text = `${waiting} waiting to send`;
  } else {
    text = sync.lastSyncedAt ? `All sent · ${clock(sync.lastSyncedAt)}` : 'All sent';
  }

  return (
    <div className={`sync sync-${tone}`}>
      <p role="status" aria-live="polite" data-testid="sync-status" data-state={!online ? 'offline' : sync.state} data-pending={sync.pending}>
        <span className="sync-dot" aria-hidden="true" />
        {text}
      </p>
      {retry && (
        <button type="button" className="sync-retry" onClick={syncNow}>
          Retry now
        </button>
      )}
    </div>
  );
}
