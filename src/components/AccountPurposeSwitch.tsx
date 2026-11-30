import { useState } from 'react';
import { ArrowLeftRight, Loader2 } from 'lucide-react';
import {
  tenderApi,
  type TelegramAccountPurpose,
  type TelegramAccountRow,
} from '@/lib/api';
import { getUser } from '@/lib/auth';

/** Назначение аккаунта: запрос ставок и дебиторка не делят аккаунты (решение 30.11). */
export const PURPOSE_LABELS: Record<TelegramAccountPurpose, string> = {
  tenders: 'Запрос ставок',
  receivables: 'Дебиторка',
};

/**
 * Связи аккаунта и смена назначения. Связи видят все — по ним понятно, свободен ли номер.
 * Менять может только админ; сервер проверяет права по базе и не даст отдать дебиторке
 * аккаунт, который знают подрядчики.
 */
export function AccountPurposeSwitch({
  account,
  onChange,
}: {
  account: TelegramAccountRow;
  onChange: () => void;
}) {
  const isAdmin = getUser()?.isAdmin ?? false;
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target: TelegramAccountPurpose =
    account.purpose === 'receivables' ? 'tenders' : 'receivables';
  const { suppliers, openInvites, recentDebtMessages } = account.links;

  // Подрядчики знают номер — переводим, только если админ подтвердил, что ответов не ждёт.
  const isForced = target === 'receivables' && suppliers > 0;

  const handleSwitchClick = async () => {
    const warning =
      target === 'receivables'
        ? 'С него будут уходить сообщения о долгах, запрос ставок его больше не возьмёт.'
        : 'Дебиторка перестанет с него писать.';
    const suppliersWarning = isForced
      ? ` Номер знают подрядчики: ${suppliers}. Если они ответят, ответ попадёт в журнал дебиторки, а не в разбор ставок; закрепление за аккаунтом снимется.`
      : '';
    if (
      !window.confirm(
        `Перевести «${account.label}» в «${PURPOSE_LABELS[target]}»? ${warning}${suppliersWarning}`,
      )
    ) {
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      await tenderApi.telegramAccounts.setPurpose(account.id, target, isForced);
      onChange();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span>
          Подрядчиков: {suppliers}
          {openInvites > 0 && ` · в открытых тендерах: ${openInvites}`}
          {recentDebtMessages > 0 &&
            ` · сообщений о долгах за 30 дней: ${recentDebtMessages}`}
        </span>
        {isAdmin && (
          <button
            type="button"
            onClick={handleSwitchClick}
            disabled={isSaving}
            className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-medium text-foreground transition-colors hover:bg-muted/50 disabled:opacity-40"
          >
            {isSaving ? (
              <Loader2 size={12} className="animate-spin" />
            ) : (
              <ArrowLeftRight size={12} />
            )}
            В «{PURPOSE_LABELS[target]}»
          </button>
        )}
      </div>
      {error && <div className="text-xs text-red-600">{error}</div>}
    </div>
  );
}
