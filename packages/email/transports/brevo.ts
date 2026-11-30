
import type { SentMessageInfo, Transport } from 'nodemailer';
import type MailMessage from 'nodemailer/lib/mailer/mail-message';

import { normalizeMailHeaders } from './normalize-headers';

const VERSION = '1.0.0';

type NodeMailerAddress = MailMessage['data']['to'];

interface BrevoAddress {
  email: string;
  name?: string;
}

interface BrevoAttachment {
  content: string;
  name: string;
}

interface BrevoTransportOptions {
  apiKey: string;
  endpoint: string;
}

/**
 * Transport for sending email through Brevo's transactional email API.
 */
export class BrevoTransport implements Transport<SentMessageInfo> {
  public name = 'BrevoTransport';
  public version = VERSION;

  private _options: BrevoTransportOptions;

  public static makeTransport(options: Partial<BrevoTransportOptions>) {
    return new BrevoTransport(options);
  }

  constructor(options: Partial<BrevoTransportOptions>) {
    const { apiKey = '', endpoint = 'https://api.brevo.com/v3/smtp/email' } = options;

    this._options = {
      apiKey,
      endpoint,
    };
  }

  public send(mail: MailMessage, callback: (_err: Error | null, _info?: SentMessageInfo) => void) {
    if (!mail.data.to || !mail.data.from) {
      return callback(new Error('Missing required fields "to" or "from"'));
    }

    const to = this.toBrevoAddresses(mail.data.to);
    const cc = this.toBrevoAddresses(mail.data.cc);
    const bcc = this.toBrevoAddresses(mail.data.bcc);

    const [from] = this.toBrevoAddresses(mail.data.from);
    const [replyTo] = this.toBrevoAddresses(mail.data.replyTo);

    if (!from) {
      return callback(new Error('Missing required field "from"'));
    }

    if (to.length === 0) {
      return callback(new Error('Missing valid recipient address'));
    }

    let attachments: BrevoAttachment[] | undefined;

    try {
      attachments = this.toBrevoAttachments(mail.data.attachments);
    } catch (err) {
      return callback(err instanceof Error ? err : new Error(String(err)));
    }

    fetch(this._options.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        accept: 'application/json',
        'api-key': this._options.apiKey,
      },
      body: JSON.stringify({
        sender: from,
        to,
        ...(cc.length > 0 ? { cc } : {}),
        ...(bcc.length > 0 ? { bcc } : {}),
        ...(replyTo ? { replyTo } : {}),
        subject: mail.data.subject ?? '',
        htmlContent: mail.data.html?.toString('utf-8') ?? '',
        textContent: mail.data.text?.toString('utf-8') ?? '',
        headers: normalizeMailHeaders(mail.data.headers),
        ...(attachments && attachments.length > 0 ? { attachment: attachments } : {}),
      }),
    })
      .then(async (res) => {
        if (res.status >= 200 && res.status <= 299) {
          const body = (await res.json().catch(() => ({}))) as { messageId?: string };

          return callback(null, {
            messageId: body.messageId ?? '',
            envelope: {
              from: from.email,
              to: to.map((address) => address.email),
            },
            accepted: to.map((address) => address.email),
            rejected: [],
            pending: [],
          });
        }

        const body = (await res.json().catch(() => null)) as
          | { message?: string; code?: string }
          | null;

        return callback(
          new Error(body?.message ?? body?.code ?? `Brevo error: ${res.status}`),
        );
      })
      .catch((err: unknown) => {
        return callback(err instanceof Error ? err : new Error(String(err)));
      });
  }

  private toBrevoAddresses(address: NodeMailerAddress): BrevoAddress[] {
    if (!address) {
      return [];
    }

    if (typeof address === 'string') {
      return [{ email: address }];
    }

    if (Array.isArray(address)) {
      return address.flatMap((item) => this.toBrevoAddresses(item));
    }

    if (address.group) {
      return this.toBrevoAddresses(address.group);
    }

    if (!address.address) {
      return [];
    }

    return [
      {
        email: address.address,
        ...(address.name ? { name: address.name } : {}),
      },
    ];
  }

  private toBrevoAttachments(
    attachments: MailMessage['data']['attachments'],
  ): BrevoAttachment[] | undefined {
    if (!attachments || attachments.length === 0) {
      return undefined;
    }

    return attachments.map((attachment) => {
      if (!attachment.content) {
        throw new Error('Brevo transport only supports attachments with inline content');
      }

      return {
        name:
          typeof attachment.filename === 'string' && attachment.filename
            ? attachment.filename
            : 'attachment',
        content: this.toBase64Content(attachment.content),
      };
    });
  }

  private toBase64Content(
    content: NonNullable<MailMessage['data']['attachments']>[number]['content'],
  ): string {
    if (typeof content === 'string') {
      return Buffer.from(content).toString('base64');
    }

    if (Buffer.isBuffer(content)) {
      return content.toString('base64');
    }

    if (content instanceof Uint8Array) {
      return Buffer.from(content).toString('base64');
    }

    if (content instanceof ArrayBuffer) {
      return Buffer.from(content).toString('base64');
    }

    throw new Error(
      'Brevo transport only supports string, Buffer, or binary attachment content',
    );
  }
}
