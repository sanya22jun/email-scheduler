import type { SenderLimitPayload } from '../../queues/names.js';

/** Slack message body for an incoming webhook (Block Kit + plain-text fallback). */
export interface SlackMessage {
  text: string;
  blocks: unknown[];
}

/** Slack mrkdwn needs &, < and > escaped in user-provided text. */
export const escapeMrkdwn = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** "09:48" in UTC. */
export const utcTime = (iso: string) => new Date(iso).toISOString().slice(11, 16);

export function senderLimitMessage(p: SenderLimitPayload): SlackMessage {
  const window = `${utcTime(p.windowStart)}–${utcTime(p.windowEnd)} UTC`;
  const resume = `${utcTime(p.resumeAt)} UTC`;
  const subject = escapeMrkdwn(p.campaignSubject || '(no subject)');
  const sender = escapeMrkdwn(p.senderEmail);
  return {
    text: `Sending limit reached: ${p.senderEmail} sent ${p.limit}/${p.limit} (${window}). Queued emails resume at ${resume}.`,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: '⏸️ Sending limit reached', emoji: true },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Sender*\n${sender}` },
          { type: 'mrkdwn', text: `*Limit*\n${p.limit}/${p.limit}` },
          { type: 'mrkdwn', text: `*Window*\n${window}` },
          { type: 'mrkdwn', text: `*Campaign*\n${subject}` },
        ],
      },
      {
        type: 'context',
        elements: [
          {
            type: 'mrkdwn',
            text: `Nothing is dropped: queued emails resume at *${resume}*.`,
          },
        ],
      },
    ],
  };
}

export function testMessage(channelName: string): SlackMessage {
  const where = channelName ? ` in ${escapeMrkdwn(channelName)}` : '';
  return {
    text: `Email Scheduler is connected${where}. Rate-limit alerts will appear here.`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `✅ *Email Scheduler is connected*${where}.\nYou'll get a message here when a sender reaches its sending limit.`,
        },
      },
    ],
  };
}
