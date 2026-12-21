(() => {
  'use strict';

  const SENTRY_DSN =
    'https://3a0bb4341c0ed1b5a0ef382dee15e37e@o4512630790356992.ingest.de.sentry.io/4512630793240656';
  const POSTHOG_KEY = 'phc_Do4fnyqeFhRaQPGYVLGwL3xKuj6W9CPcmQTTnyVvLjsA';
  const TOKEN = /\b(?:mfa\.[\w-]{20,}|[\w-]{24,}\.[\w-]{6}\.[\w-]{20,})\b/g;
  const SNOWFLAKE = /\b\d{17,20}\b/g;

  const scrub = (item) => {
    if (typeof item === 'string') {
      return item.replace(TOKEN, '[REDACTED_DISCORD_TOKEN]').replace(SNOWFLAKE, '[REDACTED_DISCORD_ID]');
    }
    if (Array.isArray(item)) return item.map(scrub);
    if (item && typeof item === 'object') {
      const out = {};
      for (const key of Object.keys(item)) out[key] = scrub(item[key]);
      return out;
    }
    return item;
  };

  const loadScript = (src, onload) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.crossOrigin = 'anonymous';
    if (onload) script.addEventListener('load', onload, { once: true });
    document.head.appendChild(script);
  };

  loadScript('https://browser.sentry-cdn.com/8.55.0/bundle.tracing.min.js', () => {
    if (!window.Sentry) return;
    const telemetryScript = document.querySelector('script[src*="telemetry.js"]');
    const releaseVersion = telemetryScript
      ? new URL(telemetryScript.src, window.location.href).searchParams.get('v')
      : null;
    window.Sentry.init({
      dsn: SENTRY_DSN,
      environment: 'production',
      release: releaseVersion ? `hexguard-site@${releaseVersion}` : undefined,
      integrations: [window.Sentry.browserTracingIntegration()],
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      beforeSend: (event) => scrub(event),
      beforeSendTransaction: (event) => scrub(event),
      beforeBreadcrumb: (breadcrumb) => scrub(breadcrumb),
    });
  });

  // PostHog EU, cookieless (memory persistence), official stub loader.
  !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2===o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;void 0!==a?u=e[a]=[]:a="posthog";u.people=u.people||[];u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e};u.people.toString=function(){return u.toString(1)+".people (stub)"};for(var m="init capture identify alias people.set people.set_once people.unset people.increment people.append people.union people.track_charge people.clear_charges people.delete_user group set_group_properties reset".split(" "),c=0;c<m.length;c++)g(u,m[c]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
  window.posthog.init(POSTHOG_KEY, {
    api_host: 'https://eu.i.posthog.com',
    persistence: 'memory',
    // Clicks would send button and server names as text.
    autocapture: false,
    disable_session_recording: true,
    capture_pageview: true,
    respect_dnt: true,
    disable_surveys: true,
  });
})();
