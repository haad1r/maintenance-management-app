import { USUAL_COLOUR } from '../../shared/brand';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Everything is escaped first; only whole addresses of websites become links. */
function paragraph(text: string): string {
  return text
    .split(/(https?:\/\/[^\s<>"']+)/)
    .map((part, n) => {
      if (n % 2 === 0) return escape(part);
      // A full stop that ends the sentence is not part of the address.
      const address = part.replace(/[.,;:!?)]+$/, '');
      return `<a href="${escape(address)}" style="color:#1d4ed8">${escape(address)}</a>${escape(part.slice(address.length))}`;
    })
    .join('')
    .replace(/\r?\n/g, '<br>');
}

export interface EmailLook {
  name: string;
  colour?: string | null;
  emailFooter?: string;
}

/** How an email looks. `text` is for programs that show no formatting, and holds the same words. */
export function renderEmail({ organization, subject, text, logo }: { organization: EmailLook | null; subject: string; text: string; logo?: string | null }): { text: string; html: string } {
  const body = text.trim().split(/\r?\n(?:[ \t]*\r?\n)+/).map((p) => `<p style="margin:0 0 16px">${paragraph(p)}</p>`).join('');
  const footer = organization?.emailFooter?.trim() ?? '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f3f5f8;font:16px/1.5 Arial,Helvetica,sans-serif;color:#1c2430">
<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;border:1px solid #dde2ea;border-top:4px solid ${escape(organization?.colour ?? USUAL_COLOUR)};border-radius:8px;overflow-wrap:anywhere">
${logo ? `<img src="${escape(logo)}" alt="" width="39" height="48" style="display:block;margin:0 0 12px;border:0">` : ''}${organization ? `<p style="margin:0 0 20px;font-weight:bold">${escape(organization.name)}</p>` : ''}${body}${footer ? `<p style="margin:8px 0 0;padding-top:16px;border-top:1px solid #dde2ea;font-size:13px;color:#5b6470">${paragraph(footer)}</p>` : ''}</div></body></html>`;
  return { text: footer ? `${text.trimEnd()}\n\n--\n${footer}` : text, html };
}
