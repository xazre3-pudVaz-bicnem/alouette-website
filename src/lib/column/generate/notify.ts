import { blogConfig } from './config';

/** 知らせ（Slack・Discord などの Incoming Webhook。ALERT_WEBHOOK_URL。任意）。失敗しても投げない */
export async function notify(text: string): Promise<void> {
  if (!blogConfig.alertWebhook) return;
  try {
    await fetch(blogConfig.alertWebhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, content: text.slice(0, 1900) }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.warn('[column] 知らせを送れませんでした', e);
  }
}
