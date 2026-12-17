/** What every client ticket email needs. All text values are untrusted and escaped here. */
export interface TicketEmailContext {
  to: string;
  requesterName: string;
  organizationName: string;
  ticketNumber: number;
  title: string;
  trackingUrl: string;
}

export interface TicketReplyEmailOptions extends TicketEmailContext {
  authorName: string;
  body: string;
  attachmentCount: number;
}

export interface TicketResolvedEmailOptions extends TicketEmailContext {
  reopenWindowDays: number;
}

export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

interface TicketEmailParts {
  subject: string;
  heading: string;
  paragraphs: string[];
  /** Quoted message, shown exactly as typed. */
  quote?: string;
  buttonLabel: string;
}

const COBALT = '#0B4EA2';
const SANS = "'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Subjects are a single header line. */
const singleLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

function renderHtml(context: TicketEmailContext, parts: TicketEmailParts): string {
  const paragraphs = parts.paragraphs
    .map((text) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#374151;">${escapeHtml(text)}</p>`)
    .join('\n          ');
  const quote = parts.quote
    ? `<div style="margin:0 0 24px;padding:16px;background:#F4F6F9;border:1px solid #DDE3EB;border-radius:6px;font-size:15px;line-height:1.6;color:#111827;word-break:break-word;">${escapeHtml(parts.quote).replace(/\r?\n/g, '<br>')}</div>`
    : '';
  const url = escapeHtml(context.trackingUrl);

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(parts.subject)}</title></head>
<body style="margin:0;padding:0;background:#F4F6F9;font-family:${SANS};color:#111827;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F6F9;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border:1px solid #DDE3EB;border-radius:8px;">
        <tr><td style="padding:20px 28px;border-bottom:1px solid #DDE3EB;font-size:15px;font-weight:700;color:${COBALT};">${escapeHtml(context.organizationName)}</td></tr>
        <tr><td style="padding:28px;">
          <p style="margin:0 0 8px;font-family:${MONO};font-size:13px;color:${COBALT};">#${context.ticketNumber}</p>
          <h1 style="margin:0 0 16px;font-size:20px;line-height:1.35;font-weight:700;color:#111827;">${escapeHtml(parts.heading)}</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#374151;">Hi ${escapeHtml(context.requesterName)},</p>
          ${paragraphs}
          ${quote}
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;">
            <tr><td style="background:${COBALT};border-radius:6px;">
              <a href="${url}" target="_blank" style="display:inline-block;padding:12px 22px;font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;">${escapeHtml(parts.buttonLabel)}</a>
            </td></tr>
          </table>
          <p style="margin:0 0 4px;font-size:13px;color:#6B7280;">Or copy this link into your browser:</p>
          <p style="margin:0;font-family:${MONO};font-size:12px;color:${COBALT};word-break:break-all;">${url}</p>
        </td></tr>
        <tr><td style="padding:16px 28px;border-top:1px solid #DDE3EB;font-size:12px;line-height:1.5;color:#6B7280;">
          This link is private to your request. Anyone who has it can read and reply to it.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function renderText(context: TicketEmailContext, parts: TicketEmailParts): string {
  return [
    `${context.organizationName} #${context.ticketNumber}`,
    parts.heading,
    `Hi ${context.requesterName},`,
    ...parts.paragraphs,
    ...(parts.quote ? [parts.quote] : []),
    `${parts.buttonLabel}:\n${context.trackingUrl}`,
    'This link is private to your request. Anyone who has it can read and reply to it.',
  ].join('\n\n');
}

function render(context: TicketEmailContext, parts: TicketEmailParts): EmailContent {
  return { subject: parts.subject, html: renderHtml(context, parts), text: renderText(context, parts) };
}

export function buildTicketReceivedEmail(context: TicketEmailContext): EmailContent {
  const title = singleLine(context.title);
  return render(context, {
    subject: `[#${context.ticketNumber}] We received your request: ${title}`,
    heading: 'We received your request',
    paragraphs: [
      `Your request "${title}" is now ticket #${context.ticketNumber}.`,
      'We\'ll email you when we reply. You can check the status or add details at any time.',
    ],
    buttonLabel: 'View your request',
  });
}

export function buildTicketReplyEmail(options: TicketReplyEmailOptions): EmailContent {
  const title = singleLine(options.title);
  const files = options.attachmentCount === 1 ? '1 file is attached.' : `${options.attachmentCount} files are attached.`;
  return render(options, {
    subject: `[#${options.ticketNumber}] New reply: ${title}`,
    heading: `${singleLine(options.authorName)} replied to your request`,
    paragraphs: [`There is a new reply on "${title}".${options.attachmentCount ? ` ${files}` : ''}`],
    quote: options.body,
    buttonLabel: 'Read and reply',
  });
}

export function buildTicketResolvedEmail(options: TicketResolvedEmailOptions): EmailContent {
  const title = singleLine(options.title);
  return render(options, {
    subject: `[#${options.ticketNumber}] Resolved: ${title}`,
    heading: 'Your request is resolved',
    paragraphs: [
      `We marked "${title}" as resolved.`,
      `If the problem is still there, you can reopen the request within ${options.reopenWindowDays} days.`,
    ],
    buttonLabel: 'View your request',
  });
}
