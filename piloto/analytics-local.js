'use strict';

(() => {
  const origin = 'https://local.iasdparadainglesa.com.br';
  if (location.origin !== origin || document.querySelector('[data-iasdpi-analytics]')) return;

  window.va = window.va || function () {
    (window.vaq = window.vaq || []).push(arguments);
  };
  window.va('beforeSend', event => {
    const url = new URL(event.url);
    if (url.origin !== origin) return null;
    url.search = '';
    url.hash = '';
    return { ...event, url: url.href };
  });

  const analytics = document.createElement('script');
  analytics.src = '/_vercel/insights/script.js';
  analytics.async = true;
  analytics.dataset.iasdpiAnalytics = '';
  document.head.append(analytics);
})();
