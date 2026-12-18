const LOCAL_DEV_API_ORIGINS = new Set([
  'http://127.0.0.1:8081',
  'http://localhost:8081',
]);

/**
 * Returns the Agent FastAPI base URL.
 *
 * In Vite development mode on localhost/127.0.0.1, requests use same-origin
 * relative paths (`/v1/...`, `/health`) via Vite's dev proxy by default so
 * ports 5173, 5174, etc. work cleanly without cross-origin preflight failures,
 * unless `VITE_AGENT_API_URL` points to a non-local backend or `VITE_USE_AGENT_PROXY=false`.
 */
export function getAgentApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_AGENT_API_URL || '').trim().replace(/\/$/, '');
  const useProxy = import.meta.env.VITE_USE_AGENT_PROXY !== 'false';

  if (import.meta.env.DEV && useProxy) {
    if (!configured || LOCAL_DEV_API_ORIGINS.has(configured)) {
      return '';
    }
  }

  if (configured) {
    return configured;
  }

  return import.meta.env.DEV ? 'http://127.0.0.1:8081' : '';
}

export function hasAgentApiEndpoint(): boolean {
  return import.meta.env.DEV || Boolean((import.meta.env.VITE_AGENT_API_URL || '').trim());
}

export function formatAgentApiError(error: unknown, fallback = 'Request failed.'): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  if (/failed to fetch|networkerror|network error|load failed/i.test(raw)) {
    return 'Unable to connect to the AI Assistant right now. Please try again shortly.';
  }
  if (/ollama is currently unavailable|local ai model \(ollama\) is currently unavailable|never falls back to paid apis/i.test(raw)) {
    return 'The AI Assistant is temporarily unavailable. Please try again later.';
  }
  if (/local asr model .* not installed/i.test(raw)) {
    return 'Offline voice recognition is unavailable for this language. Please use browser voice or type your message.';
  }
  if (/local tts voice .* not installed/i.test(raw)) {
    return 'Offline voice playback is unavailable for this language.';
  }
  if (/gemini .* not configured|vertex ai .* not configured|gemini is not configured/i.test(raw)) {
    return 'Image inspection is currently unavailable.';
  }
  return raw || fallback;
}
