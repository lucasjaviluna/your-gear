export type ConnectorPhase = 'starting' | 'ready' | 'failed' | 'cancelled' | 'closing' | 'closed' | 'close-failed' | 'cleanup-uncertain';
type Observer = (phase: ConnectorPhase) => void;

export function checkConnectorCancellation(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error('La ejecución fue cancelada.');
}

/** Bound an SDK operation without implying that cancellation rolls back its effects.
 * The owner must still close the transport. Observe late rejection even if already cancelled.
 */
export async function boundedConnector<T>(action: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void action.catch(() => {});
    throw new Error('Operación de conector cancelada o agotada.');
  }
  let listener = () => {};
  try {
    return await Promise.race([action, new Promise<never>((_, reject) => {
      listener = () => reject(new Error('Operación de conector cancelada o agotada.'));
      if (signal.aborted) listener();
      else signal.addEventListener('abort', listener, { once: true });
    })]);
  } finally { signal.removeEventListener('abort', listener); }
}

/** Coalesce repeated/concurrent closes, including failures; never retry uncertain cleanup. */
export function closeOnce(close: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => pending ??= Promise.resolve().then(close);
}

/** Only for resources owned by this operation. The adapter supplies actual startup/cleanup.
 * A failed start can have effects, so cleanup is attempted even when startup throws.
 * Preserve the primary failure; report a secondary cleanup failure separately.
 */
export async function withConnectorLifecycle<T>(options: {
  signal?: AbortSignal;
  start: () => Promise<void>;
  run: () => Promise<T>;
  close: () => Promise<void | 'uncertain'>;
  observe?: Observer;
}): Promise<T> {
  const emit = (phase: ConnectorPhase) => { try { options.observe?.(phase); } catch { /* diagnostics are not authority */ } };
  checkConnectorCancellation(options.signal);
  let failed = false;
  try {
    emit('starting');
    await options.start();
    checkConnectorCancellation(options.signal);
    emit('ready');
    const result = await options.run();
    checkConnectorCancellation(options.signal);
    return result;
  } catch (error) {
    failed = true;
    emit(options.signal?.aborted ? 'cancelled' : 'failed');
    throw error;
  } finally {
    emit('closing');
    try { const status = await options.close(); emit(status === 'uncertain' ? 'cleanup-uncertain' : 'closed'); }
    catch (error) {
      emit('close-failed');
      if (!failed) throw error;
    }
  }
}
