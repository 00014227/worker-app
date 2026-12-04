import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Mail, MessageSquare, Phone, Search } from 'lucide-react';
import { crmPilotApi, PilotChannel, PilotContact, PilotFeedMessage } from '../lib/api';
import { getUser } from '../lib/auth';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * Пилот CRM — скрытый раздел.
 *
 * Пункта меню нет, открывается прямой ссылкой, доступен только админу: раздел
 * работает на боевых данных и проверяет приёмы будущей CRM, а не является
 * инструментом логиста. Отсюда и предупреждение в шапке.
 *
 * Проверяемая идея: переписка с контрагентом одним списком независимо от
 * канала. Сегодня почта в одном окне, Telegram в другом, WhatsApp в телефоне,
 * и порядок событий сотрудник восстанавливает в голове.
 */
const CHANNEL_LABEL: Record<PilotChannel, string> = {
  email: 'Почта',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  wechat: 'WeChat',
};

/** Цвет канала в ленте: по нему видно переход между каналами без чтения подписи. */
const CHANNEL_CLASS: Record<PilotChannel, string> = {
  email: 'bg-blue-50 text-blue-700 border-blue-200',
  telegram: 'bg-sky-50 text-sky-700 border-sky-200',
  whatsapp: 'bg-green-50 text-green-700 border-green-200',
  wechat: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CrmPilotPage() {
  const isAdmin = getUser()?.isAdmin ?? false;
  const [contacts, setContacts] = useState<PilotContact[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<PilotContact | null>(null);
  const [feed, setFeed] = useState<PilotFeedMessage[]>([]);
  const [channels, setChannels] = useState<Record<PilotChannel, number> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** Чем отвечать. Канал выбирается в ленте — в этом и смысл пилота. */
  const [channel, setChannel] = useState<PilotChannel>('email');
  const [replyChannels, setReplyChannels] = useState<
    { channel: PilotChannel; available: boolean; target: string | null; reason: string | null }[]
  >([]);
  const [sending, setSending] = useState(false);
  const [sendNote, setSendNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setContacts(await crmPilotApi.contacts(search.trim() || undefined));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [search]);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  const open = async (contact: PilotContact) => {
    setSelected(contact);
    setLoading(true);
    setError(null);
    try {
      const [messages, breakdown, reply] = await Promise.all([
        crmPilotApi.feed(contact.id),
        crmPilotApi.channels(contact.id),
        crmPilotApi.replyChannels(contact.id),
      ]);
      setFeed(messages);
      setChannels(breakdown);
      setReplyChannels(reply);
      setSendNote(null);
      // Выбираем первый доступный канал: у подрядчика с одной только почтой
      // выбирать нечего, и лишний щелчок ни к чему.
      const first = reply.find((r) => r.available);
      if (first) setChannel(first.channel);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  /**
   * Отправить в WhatsApp.
   *
   * Исход показываем словами, а не галочкой: «не ушло» и «неизвестно» — разные
   * вещи, и во втором случае повторять нельзя, сообщение могло уйти.
   */
  const send = async () => {
    if (!selected || !draft.trim()) return;
    setSending(true);
    setSendNote(null);
    try {
      const res = await crmPilotApi.reply({
        supplierId: selected.id,
        channel,
        text: draft.trim(),
      });
      if (res.status === 'sent') {
        setDraft('');
        setSendNote('Ушло.');
        setFeed(await crmPilotApi.feed(selected.id));
      } else if (res.status === 'failed') {
        setSendNote(`Не ушло: ${res.error ?? 'канал отказал'}. Можно повторить.`);
      } else {
        setSendNote(
          `Исход неизвестен: ${res.error ?? 'нет ответа'}. Повторять нельзя — ` +
            'сообщение могло уйти. Посмотрите в WhatsApp.',
        );
      }
    } catch (e) {
      setSendNote((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  /** Выбранный канал со всеми его свойствами: адресом и причиной отказа. */
  const current = replyChannels.find((c) => c.channel === channel);

  const used = useMemo(
    () =>
      channels
        ? (Object.entries(channels) as [PilotChannel, number][]).filter(([, n]) => n > 0)
        : [],
    [channels],
  );

  if (!isAdmin) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        Раздел доступен только администратору.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4">
      <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
        <b>Пилот CRM.</b> Раздел скрытый и работает на боевых данных: это
        проверка приёмов будущей системы, а не рабочий инструмент. Переписка по
        всем каналам идёт одним списком, ответ уходит выбранным каналом; WeChat
        появится следующим этапом.
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4">
        {/* ── Контрагенты ── */}
        <Card className="h-[calc(100vh-180px)] overflow-hidden flex flex-col">
          <div className="p-3 border-b">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void load()}
                placeholder="Поиск подрядчика"
                className="w-full h-8 pl-8 pr-2 rounded-md border border-border text-sm"
              />
            </div>
          </div>
          <div className="flex-1 overflow-auto divide-y">
            {contacts.map((c) => (
              <button
                key={c.id}
                onClick={() => void open(c)}
                className={cn(
                  'w-full text-left px-3 py-2.5 hover:bg-muted/50 transition-colors',
                  selected?.id === c.id && 'bg-muted',
                )}
              >
                <div className="text-sm font-medium truncate">{c.name}</div>
                <div className="text-xs text-muted-foreground">
                  {c.lastContactAt
                    ? `последний разговор ${fmtWhen(c.lastContactAt)}`
                    : 'переписки нет'}
                </div>
              </button>
            ))}
            {contacts.length === 0 && (
              <div className="px-3 py-6 text-xs text-muted-foreground">
                Никого не нашли.
              </div>
            )}
          </div>
        </Card>

        {/* ── Лента ── */}
        <Card className="h-[calc(100vh-180px)] overflow-hidden flex flex-col">
          {!selected ? (
            <div className="flex-1 grid place-items-center text-sm text-muted-foreground">
              Выберите контрагента слева.
            </div>
          ) : (
            <>
              <div className="p-3 border-b flex items-center justify-between gap-3">
                <div className="text-sm font-medium">{selected.name}</div>
                <div className="flex items-center gap-1.5">
                  {used.map(([ch, n]) => (
                    <span
                      key={ch}
                      className={cn(
                        'px-1.5 py-0.5 rounded text-[11px] border',
                        CHANNEL_CLASS[ch],
                      )}
                    >
                      {CHANNEL_LABEL[ch]} · {n}
                    </span>
                  ))}
                  {used.length === 0 && !loading && (
                    <span className="text-xs text-muted-foreground">переписки нет</span>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-auto p-3 space-y-2">
                {loading && (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 size={13} className="animate-spin" /> Загружаем ленту…
                  </div>
                )}
                {feed.map((m) => (
                  <div
                    key={`${m.channel}-${m.id}`}
                    className={cn(
                      'rounded-lg border p-2.5 text-sm max-w-[80%]',
                      m.direction === 'outgoing' ? 'ml-auto bg-muted/40' : 'bg-background',
                    )}
                  >
                    <div className="flex items-center gap-2 mb-1 text-[11px]">
                      <span
                        className={cn('px-1.5 py-0.5 rounded border', CHANNEL_CLASS[m.channel])}
                      >
                        {CHANNEL_LABEL[m.channel]}
                      </span>
                      <span className="text-muted-foreground">
                        {m.direction === 'outgoing' ? 'мы' : 'подрядчик'} ·{' '}
                        {fmtWhen(m.createdAt)}
                      </span>
                      {m.fromAddr && (
                        <span className="text-muted-foreground truncate">{m.fromAddr}</span>
                      )}
                    </div>
                    {m.subject && <div className="text-xs font-medium mb-0.5">{m.subject}</div>}
                    <div className="whitespace-pre-wrap break-words">{m.text || '—'}</div>
                    {m.mediaName && (
                      <div className="mt-1 text-xs text-muted-foreground">
                        вложение: {m.mediaName}
                      </div>
                    )}
                  </div>
                ))}
                {!loading && feed.length === 0 && (
                  <div className="text-xs text-muted-foreground">
                    С этим подрядчиком ещё не переписывались.
                  </div>
                )}
              </div>

              {/* ── Ответ: канал выбирается здесь же ── */}
              <div className="border-t p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {replyChannels.map((c) => (
                    <button
                      key={c.channel}
                      type="button"
                      onClick={() => c.available && setChannel(c.channel)}
                      disabled={!c.available}
                      // Причина недоступности — во всплывающей подсказке:
                      // серая кнопка без объяснения читается как поломка.
                      title={c.available ? (c.target ?? '') : (c.reason ?? '')}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-xs border transition-colors',
                        c.available
                          ? channel === c.channel
                            ? CHANNEL_CLASS[c.channel]
                            : 'border-border hover:bg-muted/50'
                          : 'border-dashed border-border text-muted-foreground/60 cursor-not-allowed',
                      )}
                    >
                      {CHANNEL_LABEL[c.channel]}
                    </button>
                  ))}
                </div>

                <div className="flex items-end gap-2">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={
                      current?.available
                        ? `Написать в ${CHANNEL_LABEL[channel]}${current.target ? ` на ${current.target}` : ''}`
                        : 'Выберите канал выше'
                    }
                    disabled={!current?.available}
                    className="flex-1 min-h-[60px] rounded-md border border-border p-2 text-sm disabled:bg-muted/40"
                  />
                  <button
                    onClick={() => void send()}
                    disabled={sending || !draft.trim() || !current?.available}
                    className="h-9 px-3 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-40"
                  >
                    {sending ? <Loader2 size={14} className="animate-spin" /> : 'Отправить'}
                  </button>
                </div>

                {!current?.available && current?.reason && (
                  <p className="text-xs text-amber-700">{current.reason}</p>
                )}
                {channel === 'whatsapp' && current?.available && (
                  <p className="text-[11px] text-muted-foreground">
                    Тестовый номер Meta пишет только пяти подтверждённым получателям, и
                    вне окна 24 часов свободный текст канал не примет.
                  </p>
                )}
                {sendNote && <p className="text-xs text-amber-700">{sendNote}</p>}
              </div>
            </>
          )}
        </Card>
      </div>

      {error && <div className="text-sm text-red-600">{error}</div>}

      <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1">
          <Mail size={11} /> почта и <MessageSquare size={11} /> Telegram — уже работают
        </span>
        <span className="flex items-center gap-1">
          <Phone size={11} /> WhatsApp — на тестовом номере; WeChat впереди
        </span>
      </div>
    </div>
  );
}
