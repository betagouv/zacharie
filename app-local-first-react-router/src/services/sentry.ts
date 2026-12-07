import * as Sentry from '@sentry/react';
import type { Breadcrumb, BrowserOptions, ErrorEvent } from '@sentry/react';
import { scrubSensitive, scrubString } from '@app/utils/scrub-sensitive';

export type TransactionEvent = Parameters<NonNullable<BrowserOptions['beforeSendTransaction']>>[0];

interface Context {
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  [key: string]: unknown;
}

type ErrorType = Error | string;

interface PerformanceMetrics {
  network: {
    effectiveType?: string; // Chrome/Edge only - Returns '4g', '3g', '2g', 'slow-2g'
    downlink?: number; // Chrome/Edge only - Effective bandwidth in Mbps
    rtt?: number; // Chrome/Edge only - Round-trip time in ms
    saveData?: boolean; // Chrome/Edge only - User's reduced data usage preference
  };
  timing: {
    ttfb: number | null; // All browsers - Time to First Byte
    domContentLoaded: number | null; // All browsers - DOM Content Loaded time
    loadComplete: number | null; // All browsers - Full page load time
  };
  memory: {
    used: number; // Chrome/Edge only - Used JS heap size in MB
    limit: number; // Chrome/Edge only - JS heap size limit in MB
    percentage: string; // Chrome/Edge only - Memory usage percentage
  } | null; // null if not Chrome/Edge
  slowResources: Array<{ name: string; duration: number }>; // All browsers - Resources taking >2s to load
}

interface PerformanceTags {
  connection_quality: 'very_bad' | 'bad' | 'ok' | 'good' | 'excellent' | 'unknown';
  page_load_speed: 'very_slow' | 'slow' | 'ok' | 'fast' | 'unknown';
  memory_pressure: 'critical' | 'high' | 'medium' | 'low' | 'unknown';
  network_type: string;
  has_slow_resources: 'yes' | 'no';
}

function getConnectionQuality(
  ttfb: number | null,
  effectiveType?: string,
  rtt?: number
): PerformanceTags['connection_quality'] {
  // Priority 1: Use TTFB if available (most reliable)
  if (ttfb !== null) {
    if (ttfb < 100) return 'excellent'; // < 100ms
    if (ttfb < 200) return 'good'; // 100-200ms
    if (ttfb < 500) return 'ok'; // 200-500ms
    if (ttfb < 1000) return 'bad'; // 500-1000ms
    return 'very_bad'; // > 1000ms
  }

  // Priority 2: Use Network Information API
  if (effectiveType) {
    if (effectiveType === '4g') return 'good';
    if (effectiveType === '3g') return 'ok';
    if (effectiveType === '2g') return 'bad';
    if (effectiveType === 'slow-2g') return 'very_bad';
  }

  // Priority 3: Use RTT
  if (rtt !== undefined) {
    if (rtt < 100) return 'excellent';
    if (rtt < 300) return 'good';
    if (rtt < 600) return 'ok';
    if (rtt < 1000) return 'bad';
    return 'very_bad';
  }

  return 'unknown';
}

function getPageLoadSpeed(
  domContentLoaded: number | null,
  loadComplete: number | null
): PerformanceTags['page_load_speed'] {
  const metric = loadComplete || domContentLoaded;

  if (metric === null) return 'unknown';

  if (metric < 1000) return 'fast'; // < 1s
  if (metric < 2500) return 'ok'; // 1-2.5s
  if (metric < 4000) return 'slow'; // 2.5-4s
  return 'very_slow'; // > 4s
}

function getMemoryPressure(memory: PerformanceMetrics['memory']): PerformanceTags['memory_pressure'] {
  if (!memory) return 'unknown';

  const percentage = Number.parseFloat(memory.percentage);

  if (percentage < 50) return 'low';
  if (percentage < 70) return 'medium';
  if (percentage < 85) return 'high';
  return 'critical';
}

export function getPerformanceContext(): {
  metrics: PerformanceMetrics;
  tags: PerformanceTags;
} {
  interface NavigatorConnection {
    effectiveType?: string;
    downlink?: number;
    rtt?: number;
    saveData?: boolean;
  }

  interface NavigatorWithConnection extends Navigator {
    connection?: NavigatorConnection;
    mozConnection?: NavigatorConnection;
    webkitConnection?: NavigatorConnection;
  }

  interface PerformanceMemory {
    usedJSHeapSize: number;
    jsHeapSizeLimit: number;
  }

  interface PerformanceWithMemory extends Performance {
    memory?: PerformanceMemory;
  }

  const connection =
    (navigator as NavigatorWithConnection).connection ||
    (navigator as NavigatorWithConnection).mozConnection ||
    (navigator as NavigatorWithConnection).webkitConnection;

  // Navigation timing
  const navTiming = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;

  const timing = {
    ttfb: navTiming ? Math.round(navTiming.responseStart - navTiming.requestStart) : null,
    domContentLoaded: navTiming
      ? Math.round(navTiming.domContentLoadedEventEnd - navTiming.fetchStart)
      : null,
    loadComplete: navTiming ? Math.round(navTiming.loadEventEnd - navTiming.fetchStart) : null,
  };

  // Network info
  const network = {
    effectiveType: connection?.effectiveType,
    downlink: connection?.downlink ? Math.round(connection.downlink * 10) / 10 : undefined,
    rtt: connection?.rtt,
    saveData: connection?.saveData,
  };

  // Memory
  const performanceWithMemory = performance as PerformanceWithMemory;
  const memory = performanceWithMemory.memory
    ? {
        used: Math.round(performanceWithMemory.memory.usedJSHeapSize / 1024 / 1024), // MB
        limit: Math.round(performanceWithMemory.memory.jsHeapSizeLimit / 1024 / 1024), // MB
        percentage: (
          (performanceWithMemory.memory.usedJSHeapSize / performanceWithMemory.memory.jsHeapSizeLimit) *
          100
        ).toFixed(1),
      }
    : null;

  // Slow resources
  const slowResources = performance
    .getEntriesByType('resource')
    .filter((r) => r.duration > 2000)
    .slice(0, 5)
    .map((r) => ({
      name: r.name.split('?')[0].substring(0, 100), // Remove query params and limit length
      duration: Math.round(r.duration),
    }));

  // Generate metrics object
  const metrics: PerformanceMetrics = {
    network,
    timing,
    memory,
    slowResources,
  };

  // Generate easy-to-read tags
  const tags: PerformanceTags = {
    connection_quality: getConnectionQuality(timing.ttfb, network.effectiveType, network.rtt),
    page_load_speed: getPageLoadSpeed(timing.domContentLoaded, timing.loadComplete),
    memory_pressure: getMemoryPressure(memory),
    network_type: network.effectiveType || 'unknown',
    has_slow_resources: slowResources.length > 0 ? 'yes' : 'no',
  };

  return { metrics, tags };
}

export function capture(err: ErrorType, context: Context | string = {}): void {
  const parsedContext = scrubSensitive(
    typeof context === 'string' ? JSON.parse(context) : context
  ) as Context;

  if (import.meta.env.VITEST) {
    console.log('capture import.meta.env.VITEST');
    return console.log('capture', err, JSON.stringify(parsedContext, null, 2));
  }
  if (import.meta.env.VITE_ENV !== 'prod' && import.meta.env.VITE_ENV !== 'test') {
    console.log(
      'capture import.meta.env.VITE_ENV !== prod && import.meta.env.VITE_ENV !== test',
      import.meta.env.VITE_ENV
    );
    return console.log('capture', err, parsedContext);
  }

  if (parsedContext.extra && typeof parsedContext.extra === 'object') {
    try {
      const newExtra: Record<string, string> = {};
      for (const [extraKey, extraValue] of Object.entries(parsedContext.extra)) {
        newExtra[extraKey] = typeof extraValue === 'string' ? extraValue : JSON.stringify(extraValue);
      }
      parsedContext.extra = newExtra;
    } catch (e) {
      Sentry.captureMessage(String(e), parsedContext as Record<string, unknown>);
    }
  }

  // Add performance context
  try {
    const { metrics, tags } = getPerformanceContext();

    if (!parsedContext.contexts) {
      parsedContext.contexts = {};
    }
    parsedContext.contexts.performance = metrics as unknown as Record<string, unknown>;

    if (!parsedContext.tags) {
      parsedContext.tags = {};
    }
    parsedContext.tags = { ...parsedContext.tags, ...tags };
  } catch (e) {
    console.error('Failed to get performance context', e);
  }

  console.log('capture going to Sentry', err, parsedContext);

  if (typeof err === 'string') {
    Sentry.captureMessage(err, parsedContext as Record<string, unknown>);
  } else {
    Sentry.captureException(err, parsedContext as Record<string, unknown>);
  }
}

// Branché en `beforeSend` : masque les secrets (mots de passe, jetons) et données personnelles, y compris
// dans l'URL et le Referer ajoutés automatiquement par Sentry. De l'utilisateur, on ne garde que id et rôle.
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  if (event.message) event.message = scrubString(event.message);
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = scrubString(exception.value);
  }
  if (event.request) event.request = scrubSensitive(event.request) as ErrorEvent['request'];
  if (event.extra) event.extra = scrubSensitive(event.extra) as ErrorEvent['extra'];
  if (event.contexts) event.contexts = scrubSensitive(event.contexts) as ErrorEvent['contexts'];
  if (event.user) event.user = { id: event.user.id, role: event.user.role };
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubSentryBreadcrumb);
  return event;
}

export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  return {
    ...breadcrumb,
    message: breadcrumb.message ? scrubString(breadcrumb.message) : breadcrumb.message,
    data: breadcrumb.data ? (scrubSensitive(breadcrumb.data) as Breadcrumb['data']) : breadcrumb.data,
  };
}

// Branché en `beforeSendTransaction` : Sentry n'appelle pas `beforeSend` pour les transactions (traces de
// performance), qui embarquent pourtant l'URL complète de la page (ex. lien de réinitialisation du mot de passe
// ou d'invitation) dans `request.url`, les contextes et les spans.
export function scrubSentryTransaction(event: TransactionEvent): TransactionEvent {
  const scrubbed = scrubSensitive(event) as TransactionEvent;
  if (event.user) scrubbed.user = { id: event.user.id, role: event.user.role };
  return scrubbed;
}
