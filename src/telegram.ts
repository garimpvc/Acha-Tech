import type { FetchLike } from './shopee.ts';

export class TelegramError extends Error {
  constructor(
    message: string,
    public status: number | null = null,
  ) {
    super(message);
  }
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  channel_post?: TgMessage;
  my_chat_member?: {
    chat: { id: number; type: string; title?: string; username?: string };
    from: { id: number };
    new_chat_member: { status: string; user: { id: number } };
  };
}

export interface TgMessage {
  message_id: number;
  chat: { id: number; type: string; title?: string };
  from?: { id: number; first_name?: string };
  text?: string;
}

export class TelegramClient {
  constructor(
    private token: string,
    private fetcher: FetchLike = fetch,
  ) {}

  private url(method: string) {
    return `https://api.telegram.org/bot${this.token}/${method}`;
  }

  async call<T>(method: string, body?: Record<string, unknown> | FormData): Promise<T> {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const res = await this.fetcher(this.url(method), {
      method: 'POST',
      headers: isForm ? undefined : { 'Content-Type': 'application/json' },
      body: isForm ? (body as FormData) : JSON.stringify(body ?? {}),
    });
    let data: { ok: boolean; result?: T; description?: string };
    try {
      data = await res.json();
    } catch {
      throw new TelegramError(`Telegram respondeu HTTP ${res.status}`, res.status);
    }
    if (!data.ok) {
      const hint = res.status === 401 ? ' (token do bot inválido)' : res.status === 403 ? ' (o bot não tem permissão nesse chat)' : '';
      throw new TelegramError(`Telegram: ${data.description ?? 'erro'}${hint}`, res.status);
    }
    return data.result as T;
  }

  getMe() {
    return this.call<{ id: number; username: string }>('getMe');
  }

  getUpdates(offset: number) {
    return this.call<TgUpdate[]>('getUpdates', {
      offset,
      timeout: 0,
      allowed_updates: ['message', 'channel_post', 'my_chat_member'],
    });
  }

  sendMessage(chatId: number, text: string) {
    return this.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true });
  }

  /** Posta a arte (ou a foto por URL, se a arte falhar) com legenda e botão de compra. */
  async sendOffer(chatId: number, caption: string, buttonUrl: string, buttonText: string, photo: Uint8Array | string) {
    const markup = { inline_keyboard: [[{ text: buttonText, url: buttonUrl }]] };
    if (typeof photo === 'string') {
      return this.call<{ message_id: number }>('sendPhoto', {
        chat_id: chatId,
        photo,
        caption,
        parse_mode: 'HTML',
        reply_markup: markup,
      });
    }
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    form.append('reply_markup', JSON.stringify(markup));
    form.append('photo', new Blob([new Uint8Array(photo).buffer], { type: 'image/jpeg' }), 'oferta.jpg');
    return this.call<{ message_id: number }>('sendPhoto', form);
  }

  sendText(chatId: number, text: string, buttonUrl: string, buttonText: string) {
    return this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: buttonText, url: buttonUrl }]] },
    });
  }
}
