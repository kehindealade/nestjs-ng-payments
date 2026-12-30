import { PaymentsError, PaymentsErrorCode } from './errors';
import { ProviderName } from '../payments.types';

function errorCode(status: number, body: { code?: string; message?: string } | null): PaymentsErrorCode {
  if (status === 401) return 'INVALID_CREDENTIALS';
  if (status >= 500) return 'PROVIDER_UNAVAILABLE';
  const text = `${body?.code ?? ''} ${body?.message ?? ''}`.replace(/_/g, ' ');
  if (status === 404 || /\bnot found\b|\bno\b.*\bfound\b/i.test(text)) return 'NOT_FOUND';
  if (status === 429) return 'RATE_LIMITED';
  return 'REQUEST_REJECTED';
}

function wait(attempt: number, retryAfter?: string | null) {
  const seconds = Number(retryAfter);
  const ms = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 5000) : 300 * 2 ** (attempt - 1);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Calls a provider API. GETs are retried on network errors, 429 and 5xx; writes are never retried. */
export async function request<T>(options: {
  provider: ProviderName;
  url: string;
  secretKey: string;
  method: 'GET' | 'POST';
  body?: unknown;
  timeoutMs: number;
}): Promise<T> {
  const attempts = options.method === 'GET' ? 3 : 1;
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(options.url, {
        method: options.method,
        headers: {
          Authorization: `Bearer ${options.secretKey}`,
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      if (attempt < attempts) {
        await wait(attempt);
        continue;
      }
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new PaymentsError(
        timedOut ? 'TIMEOUT' : 'PROVIDER_UNAVAILABLE',
        options.provider,
        timedOut ? `${options.provider} did not respond in ${options.timeoutMs}ms` : `Could not reach ${options.provider}`,
        { cause: error },
      );
    }

    const body = await response.json().catch(() => null);
    if (response.ok && body && body.status !== false && body.status !== 'error') return body as T;

    const unreadable = response.ok && !body;
    if ((unreadable || response.status === 429 || response.status >= 500) && attempt < attempts) {
      await wait(attempt, response.headers.get('retry-after'));
      continue;
    }
    throw new PaymentsError(
      unreadable ? 'PROVIDER_UNAVAILABLE' : errorCode(response.status, body),
      options.provider,
      body?.message ?? `${options.provider} returned ${response.status}${unreadable ? ' with an unreadable body' : ''}`,
      { status: response.status, providerCode: body?.code, response: body },
    );
  }
}
