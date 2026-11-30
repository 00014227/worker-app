import { useState } from 'react';
import { Loader2, Mail, Send, X } from 'lucide-react';
import {
  receivablesApi,
  type DebtChannels,
  type DebtContact,
  type DebtContactKind,
} from '@/lib/api';
import { Input } from '@/components/ui/input';
import { formatDateTime } from './receivables-meta';
import { Notice, Panel, SectionTitle, buttonClass } from './receivables-ui';

/**
 * Куда писать клиенту о долге: почта и Telegram ведутся здесь, а не в 1С (правка
 * пользователей 30.11). Корректные адреса из 1С перенесены один раз, дальше их правят
 * админы, юристы и назначенные сотрудники. Каналы включаются здесь же: выключенный не
 * используется, даже если контакт есть. Telegram — письма 1–4 коротким сообщением; письмо 5
 * в Telegram не идёт (только черновик в Didox).
 */

const KIND_LABELS: Record<DebtContactKind, string> = {
  email: 'Почта',
  telegram: 'Telegram',
};

const PLACEHOLDERS: Record<DebtContactKind, string> = {
  email: 'buh@client.uz',
  telegram: '@username, t.me/username или +998 90 123 45 67',
};

function contactOrigin(contact: DebtContact): string {
  if (contact.source === '1c') return 'из 1С';
  return `добавил ${contact.createdBy ?? '—'}, ${formatDateTime(contact.createdAt)}`;
}

export function ContactsSection({
  customerId,
  contacts,
  channels,
  canEdit,
  onChanged,
}: {
  customerId: string;
  contacts: DebtContact[];
  channels: DebtChannels;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [kind, setKind] = useState<DebtContactKind>('email');
  const [value, setValue] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasKind = (contactKind: DebtContactKind) =>
    contacts.some((contact) => contact.kind === contactKind);
  // Писать есть куда, если включён хоть один канал, где есть контакт.
  const canReach =
    (channels.email && hasKind('email')) ||
    (channels.telegram && hasKind('telegram'));

  const handleChannelClick = async (channel: DebtContactKind) => {
    setError(null);
    try {
      await receivablesApi.setChannels(customerId, {
        [channel]: !channels[channel],
      });
      onChanged();
    } catch (saveError) {
      setError((saveError as Error).message);
    }
  };

  const handleAddClick = async () => {
    setIsSaving(true);
    setError(null);
    try {
      await receivablesApi.addContact(customerId, {
        kind,
        value: value.trim(),
      });
      setValue('');
      onChanged();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveClick = async (contact: DebtContact) => {
    if (
      !window.confirm(`Удалить ${contact.value}? Писем туда больше не будет.`)
    ) {
      return;
    }
    setError(null);
    try {
      await receivablesApi.removeContact(contact.id);
      onChanged();
    } catch (removeError) {
      setError((removeError as Error).message);
    }
  };

  return (
    <section className="space-y-2.5">
      <SectionTitle>Контакты для рассылки</SectionTitle>

      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-muted-foreground">Слать:</span>
        {(Object.keys(KIND_LABELS) as DebtContactKind[]).map((channel) => (
          <button
            type="button"
            key={channel}
            onClick={() => handleChannelClick(channel)}
            disabled={!canEdit}
            aria-pressed={channels[channel]}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 disabled:cursor-default ${channels[channel] ? 'bg-primary text-primary-foreground' : 'bg-[#E8ECF3] text-slate-500 line-through'}`}
          >
            {channel === 'email' ? <Mail size={14} /> : <Send size={14} />}
            {KIND_LABELS[channel]}
          </button>
        ))}
        {channels.telegram && (
          <span className="text-[12px] text-muted-foreground">
            Telegram — письма 1–4 коротким сообщением, не больше 20 в день на
            всех
          </span>
        )}
      </div>

      {!canReach && (
        <Notice tone="red">
          Писать некуда — нет почты или Telegram во включённых каналах, письма о
          долге не уходят.
          {canEdit
            ? ' Добавьте контакт или включите канал.'
            : ' Исправить может юрист или админ.'}
        </Notice>
      )}

      {contacts.length > 0 && (
        <Panel className="divide-y divide-[#EEF1F6] py-1 text-[13px]">
          {contacts.map((contact) => (
            <div
              key={contact.id}
              className="flex items-center justify-between gap-3 py-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium">
                  {contact.kind === 'email' ? (
                    <Mail size={14} className="shrink-0" />
                  ) : (
                    <Send size={14} className="shrink-0" />
                  )}
                  <span className="truncate">{contact.value}</span>
                </div>
                <div className="text-[12px] text-muted-foreground">
                  {contactOrigin(contact)}
                </div>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => handleRemoveClick(contact)}
                  aria-label={`Удалить ${contact.value}`}
                  className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted/60 hover:text-red-700"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          ))}
        </Panel>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-[9px] border border-border bg-card p-0.5 text-[13px]">
            {(Object.keys(KIND_LABELS) as DebtContactKind[]).map(
              (contactKind) => (
                <button
                  type="button"
                  key={contactKind}
                  onClick={() => setKind(contactKind)}
                  aria-pressed={kind === contactKind}
                  className={`h-8 rounded-[7px] px-3 ${kind === contactKind ? 'bg-primary text-primary-foreground' : 'text-slate-700 hover:bg-muted/60'}`}
                >
                  {KIND_LABELS[contactKind]}
                </button>
              ),
            )}
          </div>
          <Input
            aria-label={KIND_LABELS[kind]}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && value.trim()) handleAddClick();
            }}
            maxLength={255}
            placeholder={PLACEHOLDERS[kind]}
            className="h-9 min-w-[200px] flex-1 text-[13px]"
          />
          <button
            type="button"
            onClick={handleAddClick}
            disabled={isSaving || !value.trim()}
            className={buttonClass.primary}
          >
            {isSaving && <Loader2 size={14} className="animate-spin" />}
            Добавить
          </button>
        </div>
      )}

      {error && <Notice tone="red">{error}</Notice>}
    </section>
  );
}
