import { config } from './config.js';

export async function postHook(kind, payload) {
  const url = kind === 'ask' ? config.hooks.askUrl : config.hooks.submitUrl;
  if (!url) {
    return {
      sent: false,
      reason: 'hook URL 未配置（请在 .env 设置 HOOK_SUBMIT_URL / HOOK_ASK_URL）',
    };
  }

  const headers = {
    'Content-Type': 'application/json',
    ...config.hooks.headers,
  };
  if (config.hooks.secret) {
    // Grok Bot 的 webhook 接受 Authorization: Bearer；同时保留 X-Hook-Secret 兼容本地接收脚本
    headers['Authorization'] = `Bearer ${config.hooks.secret}`;
    headers['X-Hook-Secret'] = config.hooks.secret;
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        kind,
        sentAt: new Date().toISOString(),
        ...payload,
      }),
    });
    const text = await res.text();
    return {
      sent: res.ok,
      status: res.status,
      response: text.slice(0, 2000),
      reason: res.ok ? 'ok' : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      sent: false,
      reason: err.message || String(err),
    };
  }
}
